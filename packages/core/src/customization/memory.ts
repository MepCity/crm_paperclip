import { z } from "zod";
import { ConflictError, errorText, NotFoundError } from "../errors";
import { lookupTargetModules } from "../records/contract";
import type { CustomLookup } from "../records/made-modules";
import { subformColumns } from "../records/subform";
import { emptySnapshot, immutable, invalid, resolveEffectiveModule } from "./resolver";
import { baselineSchema, parse, patchSchema } from "./schema";
import type {
  CustomizationAuditEntry,
  CustomizationField,
  CustomizationPatch,
  CustomizationPort,
  CustomizationRevision,
  CustomizationSnapshot,
  EffectiveModuleDefinition,
  ModuleBaseline,
} from "./types";

export class CustomizationConflictError extends ConflictError {
  override name = "CustomizationConflictError";
  constructor(
    readonly expectedRevision: number,
    readonly actualRevision: number,
  ) {
    super("Customization revision changed. Refresh the schema before retrying.");
  }
}

export interface StoredCustomization {
  snapshot: CustomizationSnapshot;
  audit: readonly CustomizationAuditEntry[];
}

/** Where the snapshots of an organization live. The record store keeps them in PostgreSQL. */
export interface CustomizationStorage {
  /** Loads the organization when its state is not in memory yet. */
  open?(orgId: string): Promise<void>;
  /** Whether the organization has the module; without it every known module exists. */
  exists?(orgId: string, module: string): boolean;
  /** Replaced as a whole by every publication, so its identity tells whether anything changed. */
  modules(orgId: string): ReadonlyMap<string, StoredCustomization>;
  replace(orgId: string, next: ReadonlyMap<string, StoredCustomization>): void;
  /**
   * Fields the module has while a feature of the organization is on. They are never stored in a
   * definition, so they come and go with the feature. The same list means the same fields.
   */
  featureFields?(orgId: string, module: string): readonly CustomizationField[] | undefined;
  /** Adapts the records to a publication, in the same commit; runs after `replace`. */
  published?(
    orgId: string,
    module: string,
    before: EffectiveModuleDefinition,
    after: EffectiveModuleDefinition,
    renumber: CustomizationPatch["renumber"],
  ): void;
  /** Runs one synchronous publication; the promise resolves once it is durable. */
  transact<T>(orgId: string, work: () => T): T | Promise<T>;
}

/** Baselines resolved on first use; all share one version. */
export interface BaselineSource {
  version: string;
  has(module: string): boolean;
  load(module: string): ModuleBaseline;
}
const isList = (
  value: readonly ModuleBaseline[] | BaselineSource,
): value is readonly ModuleBaseline[] => Array.isArray(value);

const NOTHING_STORED: ReadonlyMap<string, StoredCustomization> = new Map();
function memoryStorage(): CustomizationStorage {
  const organizations = new Map<string, ReadonlyMap<string, StoredCustomization>>();
  return {
    modules: (orgId) => organizations.get(orgId) ?? NOTHING_STORED,
    replace: (orgId, next) => {
      organizations.set(orgId, next);
    },
    transact: (_orgId, work) => work(),
  };
}

/**
 * Metadata adapter over a pluggable storage. No await separates the revision check and the
 * publication. This is not the record-write coordinator or an authorization service.
 */
export class InMemoryCustomizationAdapter implements CustomizationPort {
  private publicationGuard?: (
    orgId: string,
    module: string,
    before: EffectiveModuleDefinition,
    after: EffectiveModuleDefinition,
  ) => void;

  /** One coordinator owns this adapter for its entire lifetime. */
  setPublicationGuard(guard: NonNullable<InMemoryCustomizationAdapter["publicationGuard"]>): void {
    if (this.publicationGuard) invalid("A schema coordinator is already attached.");
    this.publicationGuard = guard;
  }

  get coordinated(): boolean {
    return this.publicationGuard !== undefined;
  }

  private readonly source?: BaselineSource;
  private readonly baselines = new Map<string, ModuleBaseline>();
  private readonly initialRevisions = new Map<string, number>();
  /** By stored snapshot, so a reloaded or rolled back state can never meet a stale entry. */
  private resolved = new WeakMap<CustomizationSnapshot, EffectiveModuleDefinition>();
  private readonly untouched = new Map<string, EffectiveModuleDefinition>();
  private readonly organizations = new Set<string>();

  auditEntries(orgId: string, module: string): readonly CustomizationAuditEntry[] {
    return immutable(structuredClone(this.storage.modules(orgId).get(module)?.audit ?? []));
  }

  /** The names an organization gave its modules; a module without one keeps the built-in name. */
  moduleNames(
    orgId: string,
  ): ReadonlyMap<string, { singularLabel?: string; pluralLabel?: string }> {
    return new Map(
      [...this.storage.modules(orgId)].flatMap(([module, { snapshot }]) =>
        snapshot.moduleProperties ? [[module, snapshot.moduleProperties] as const] : [],
      ),
    );
  }

  /** The lookup fields an organization added, with the modules they point to. */
  customLookups(orgId: string): readonly CustomLookup[] {
    return [...this.storage.modules(orgId)].flatMap(([module, { snapshot }]) =>
      snapshot.fields
        .filter((field) => field.lifecycle === "active" && field.dataType === "lookup")
        .map((field) => ({
          module,
          field: field.apiName,
          label: field.label,
          targets: lookupTargetModules(field),
        })),
    );
  }

  /** Fields of other modules that point to a module or read its records. */
  pointersTo(orgId: string, target: string): readonly { module: string; label: string }[] {
    return [...this.storage.modules(orgId)].flatMap(([module, { snapshot }]) =>
      module === target
        ? []
        : snapshot.fields
            .filter(
              (field) =>
                field.lifecycle === "active" &&
                ([field, ...subformColumns(field)].some((one) =>
                  lookupTargetModules(one).includes(target),
                ) ||
                  field.rollup?.module === target),
            )
            .map(({ label }) => ({ module, label })),
    );
  }

  constructor(
    baselines: readonly ModuleBaseline[] | BaselineSource,
    private readonly storage: CustomizationStorage = memoryStorage(),
  ) {
    if (!isList(baselines)) {
      this.source = baselines;
      return;
    }
    for (const input of baselines) {
      const baseline = parse(baselineSchema, input);
      if (this.baselines.has(baseline.apiName)) invalid("Duplicate baseline module.");
      resolveEffectiveModule(baseline);
      this.baselines.set(baseline.apiName, immutable(baseline));
      this.initialRevisions.set(baseline.apiName, 0);
    }
  }

  hasModule(module: string): boolean {
    return this.baselines.has(module) || this.source?.has(module) === true;
  }

  /** Whether this organization has the module; one made by an administrator is only theirs. */
  organizationHas(orgId: string, module: string): boolean {
    return this.hasModule(module) && this.storage.exists?.(orgId, module) !== false;
  }

  private assertExists(orgId: string, module: string): void {
    if (this.storage.exists?.(orgId, module) === false)
      throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
  }

  /** Whether the organization has ever published a change to the module. */
  customized(orgId: string, module: string): boolean {
    return (
      this.storage.modules(orgId).has(module) ||
      this.storage.featureFields?.(orgId, module) !== undefined
    );
  }

  /** The modules the organization has published a change to. */
  customizedModules(orgId: string): readonly string[] {
    return [...this.storage.modules(orgId).keys()].filter((module) =>
      this.organizationHas(orgId, module),
    );
  }

  /** The token of `schemaRevision`, without resolving a module nobody customized. */
  revision(orgId: string, module: string): string {
    this.assertExists(orgId, module);
    if (this.source?.has(module) && !this.customized(orgId, module))
      return `${this.source.version}:0`;
    const { baselineVersion, revision } = this.readEffectiveSync(orgId, module);
    return `${baselineVersion}:${revision}`;
  }

  private loadBaseline(module: string): ModuleBaseline | undefined {
    if (!this.source?.has(module)) return undefined;
    const baseline = immutable(parse(baselineSchema, this.source.load(module)));
    this.baselines.set(module, baseline);
    return baseline;
  }

  private baseline(module: string): ModuleBaseline {
    const baseline = this.baselines.get(module) ?? this.loadBaseline(module);
    if (!baseline) throw new NotFoundError("Unknown customization module.");
    return baseline;
  }

  /** The definition in code a module starts from. */
  baselineOf(module: string): ModuleBaseline {
    return this.baseline(module);
  }

  private snapshot(orgId: string, module: string): CustomizationSnapshot {
    if (!orgId) invalid("Organization is required.");
    this.assertExists(orgId, module);
    return (
      this.storage.modules(orgId).get(module)?.snapshot ?? {
        ...emptySnapshot(this.baseline(module)),
        revision: this.initialRevisions.get(module) ?? 0,
      }
    );
  }

  /** Resolves when the synchronous readers below answer from the stored state. */
  async open(orgId: string): Promise<void> {
    await this.storage.open?.(orgId);
  }

  /** Changes with every publication for the organization. */
  version(orgId: string): unknown {
    return this.storage.modules(orgId);
  }

  async readEffective(orgId: string, module: string): Promise<EffectiveModuleDefinition> {
    if (this.storage.open) await this.storage.open(orgId);
    return this.readEffectiveSync(orgId, module);
  }

  /** Retired organization-added fields (omitted from effective reads) so admins can restore them. */
  retiredFields(orgId: string, module: string): readonly CustomizationField[] {
    const snapshot = this.snapshot(orgId, module);
    return snapshot.fields.filter((field) => field.lifecycle === "retired");
  }

  readEffectiveSync(orgId: string, module: string): EffectiveModuleDefinition {
    const baseline = this.baseline(module);
    if (!orgId) invalid("Organization is required.");
    this.assertExists(orgId, module);
    this.organizations.add(orgId);
    const stored = this.storage.modules(orgId).get(module)?.snapshot;
    const cached = stored ? this.resolved.get(stored) : this.untouched.get(module);
    if (cached) return this.withFeatures(orgId, cached);
    const effective = resolveEffectiveModule(baseline, this.snapshot(orgId, module));
    if (stored) this.resolved.set(stored, effective);
    else this.untouched.set(module, effective);
    return this.withFeatures(orgId, effective);
  }

  private readonly featured = new WeakMap<
    EffectiveModuleDefinition,
    { added: readonly CustomizationField[]; result: EffectiveModuleDefinition }
  >();
  private withFeatures(
    orgId: string,
    effective: EffectiveModuleDefinition,
  ): EffectiveModuleDefinition {
    const added = this.storage.featureFields?.(orgId, effective.apiName);
    if (!added) return effective;
    const known = this.featured.get(effective);
    if (known?.added === added) return known.result;
    const result = { ...effective, fields: [...effective.fields, ...added] };
    this.featured.set(effective, { added, result });
    return result;
  }

  async applyPatch(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    input: CustomizationPatch,
    audit?: Omit<CustomizationAuditEntry, "revision">,
    /** Compares the patch with other modules in the commit itself, where nothing can come between. */
    guard?: () => void,
  ): Promise<EffectiveModuleDefinition> {
    if (this.storage.open) await this.storage.open(orgId);
    return this.storage.transact(orgId, () => {
      guard?.();
      return this.publish(orgId, module, expectedRevision, input, audit);
    });
  }

  private publish(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    input: CustomizationPatch,
    audit?: Omit<CustomizationAuditEntry, "revision">,
  ): EffectiveModuleDefinition {
    const previous = this.snapshot(orgId, module);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      invalid("Invalid expected revision.");
    if (previous.revision !== expectedRevision) {
      throw new CustomizationConflictError(expectedRevision, previous.revision);
    }
    const patch = parse(patchSchema, input);
    if (patch.addFields?.some((field) => field.lifecycle !== "active")) {
      invalid("New custom fields must be active.");
    }
    const lifecycleIds = [...(patch.retireFields ?? []), ...(patch.restoreFields ?? [])];
    if (
      new Set(lifecycleIds).size !== lifecycleIds.length ||
      lifecycleIds.some((id) => !previous.fields.some((field) => field.id === id))
    )
      invalid("Lifecycle changes require distinct existing custom field identities.");
    if (
      patch.retireFields?.some(
        (id) => previous.fields.find((field) => field.id === id)?.lifecycle !== "active",
      ) ||
      patch.restoreFields?.some(
        (id) => previous.fields.find((field) => field.id === id)?.lifecycle !== "retired",
      )
    )
      invalid("Lifecycle transition does not match the current field state.");
    if (lifecycleIds.length && !this.publicationGuard)
      invalid("Lifecycle changes require a schema coordinator.");
    if (patch.retireFields?.some((id) => Object.hasOwn(patch.fieldPatches ?? {}, id)))
      invalid("Cannot patch a field while retiring it.");
    const patches = new Map(Object.entries(previous.fieldPatches));
    for (const [id, properties] of Object.entries(patch.fieldPatches ?? {})) {
      patches.set(id, { ...patches.get(id), ...properties });
    }
    for (const id of patch.retireFields ?? []) patches.delete(id);
    const candidate: CustomizationSnapshot = {
      ...previous,
      revision: previous.revision + 1,
      ...(patch.moduleProperties
        ? { moduleProperties: { ...previous.moduleProperties, ...patch.moduleProperties } }
        : {}),
      fields: [...previous.fields, ...(patch.addFields ?? [])].map((field) => ({
        ...field,
        ...(patch.retireFields?.includes(field.id) ? previous.fieldPatches[field.id] : {}),
        lifecycle: patch.retireFields?.includes(field.id)
          ? ("retired" as const)
          : patch.restoreFields?.includes(field.id)
            ? ("active" as const)
            : field.lifecycle,
      })),
      fieldPatches: Object.fromEntries(patches),
      ...(patch.layouts !== undefined ? { layouts: patch.layouts } : {}),
      ...(patch.views !== undefined ? { views: patch.views } : {}),
      ...(patch.conversionMapping !== undefined
        ? { conversionMapping: patch.conversionMapping }
        : {}),
      ...(patch.validationRules !== undefined ? { validationRules: patch.validationRules } : {}),
      ...(patch.layoutRules !== undefined ? { layoutRules: patch.layoutRules } : {}),
      ...(patch.fieldDependencies !== undefined
        ? { fieldDependencies: patch.fieldDependencies }
        : {}),
      ...(patch.pipelines !== undefined ? { pipelines: patch.pipelines } : {}),
    };
    return this.commit(orgId, module, candidate, audit, patch.renumber);
  }

  /**
   * Puts a whole definition in place of the module's own, for work that carries definitions from
   * one organization to another (ADR 0043). Only inside a commit of the storage; every check of an
   * ordinary publication applies.
   */
  replaceDefinition(
    orgId: string,
    module: string,
    definition: Omit<CustomizationSnapshot, "revision" | "baselineVersion">,
    audit: Omit<CustomizationAuditEntry, "revision">,
  ): EffectiveModuleDefinition {
    const { revision, baselineVersion } = this.snapshot(orgId, module);
    const candidate = { ...definition, baselineVersion, revision: revision + 1 };
    return this.commit(orgId, module, candidate, audit);
  }

  /** What the organization has stored for a module; empty before its first change. */
  definition(orgId: string, module: string): CustomizationSnapshot {
    return this.snapshot(orgId, module);
  }

  private commit(
    orgId: string,
    module: string,
    candidate: CustomizationSnapshot,
    audit?: Omit<CustomizationAuditEntry, "revision">,
    renumber?: CustomizationPatch["renumber"],
  ): EffectiveModuleDefinition {
    const effective = this.withFeatures(
      orgId,
      resolveEffectiveModule(this.baseline(module), candidate),
    );
    for (const id of renumber?.fieldIds ?? [])
      if (!effective.fields.some((field) => field.id === id && field.autoNumber))
        invalid("Only auto number fields can be numbered again.");
    const before = this.readEffectiveSync(orgId, module);
    this.publicationGuard?.(orgId, module, before, effective);
    // Only publish a detached, fully validated snapshot. Failure above changes nothing.
    const next = new Map(this.storage.modules(orgId));
    const entries = this.auditEntries(orgId, module);
    const entry =
      audit === undefined
        ? undefined
        : parse(
            z.strictObject({
              actorId: z.string().min(1),
              operation: z.string().min(1),
              targetIds: z.array(z.string().min(1)),
              timestamp: z.iso.datetime(),
              revision: z.int().positive(),
            }),
            { ...audit, revision: candidate.revision },
          );
    next.set(
      module,
      immutable(
        structuredClone({
          snapshot: candidate,
          audit: entry ? [...entries, entry] : entries,
        }),
      ),
    );
    this.storage.replace(orgId, next);
    this.organizations.add(orgId);
    this.storage.published?.(orgId, module, before, effective, renumber);
    return effective;
  }

  /** Validate every tenant before activating a baseline. Any failure retains all old state. */
  upgradeBaseline(input: ModuleBaseline): void {
    const baseline = parse(baselineSchema, input);
    const previous = this.baseline(baseline.apiName);
    if (baseline.version === previous.version)
      invalid("A baseline upgrade requires a new version.");
    resolveEffectiveModule(baseline);
    // Stable identities and reserved historical names must survive baseline upgrades.
    for (const field of previous.fields) {
      const next = baseline.fields.find((candidate) => candidate.id === field.id);
      if (
        !next ||
        next.apiName !== field.apiName ||
        next.dataType !== field.dataType ||
        (field.lifecycle === "retired" && next.lifecycle !== "retired")
      ) {
        invalid("Baseline upgrade cannot remove or reidentify existing fields.");
      }
    }
    if (previous.reservedApiNames.some((name) => !baseline.reservedApiNames.includes(name))) {
      invalid("Baseline upgrade cannot release reserved names.");
    }
    const candidates = new Map<string, CustomizationSnapshot>();
    for (const orgId of this.organizations) {
      const snapshot = this.snapshot(orgId, baseline.apiName);
      const candidate = {
        ...snapshot,
        baselineVersion: baseline.version,
        revision: snapshot.revision + 1,
      };
      const effective = resolveEffectiveModule(baseline, candidate);
      this.publicationGuard?.(
        orgId,
        baseline.apiName,
        this.readEffectiveSync(orgId, baseline.apiName),
        effective,
      );
      candidates.set(orgId, immutable(structuredClone(candidate)));
    }
    for (const [orgId, candidate] of candidates) {
      const modules = new Map(this.storage.modules(orgId));
      modules.set(baseline.apiName, {
        snapshot: candidate,
        audit: this.auditEntries(orgId, baseline.apiName),
      });
      this.storage.replace(orgId, modules);
    }
    this.baselines.set(baseline.apiName, immutable(baseline));
    this.untouched.delete(baseline.apiName);
    this.resolved = new WeakMap();
    this.initialRevisions.set(
      baseline.apiName,
      (this.initialRevisions.get(baseline.apiName) ?? 0) + 1,
    );
  }
}
