import { z } from "zod";
import { ConflictError, errorText, isAppError, NotFoundError } from "../errors";
import {
  ADDRESS_PART_ORDER,
  addressPartName,
  isAddress,
  MAX_ADDRESS_API_NAME,
  MAX_FIELD_API_NAME,
} from "../records/address-fields";
import { lookupTargetModules } from "../records/contract";
import type { CustomLookup } from "../records/made-modules";
import {
  historyApiName,
  isPicklistHistoryModule,
  supportsPicklistHistory,
} from "../records/picklist-history";
import { isReservedFieldName } from "../records/reserved-names";
import { subformColumns } from "../records/subform";
import { addressPartsOf } from "./address-fields";
import { fieldApiNameSchema } from "./commands";
import {
  type FieldRename,
  renamedDefinition,
  renamedOrder,
  renamedRelatedListKeys,
} from "./field-rename";
import { type GlobalSet, type GlobalSets, noneOf } from "./global-sets";
import { refusal } from "./refusals";
import {
  emptySnapshot,
  immutable,
  invalid,
  resolveEffectiveModule,
  yieldedBaseline,
} from "./resolver";
import { baselineSchema, parse, patchSchema } from "./schema";
import type {
  CustomizationAuditEntry,
  CustomizationField,
  CustomizationPatch,
  CustomizationPort,
  CustomizationRevision,
  CustomizationSnapshot,
  EffectiveModuleDefinition,
  FieldDependencyDefinition,
  ModuleBaseline,
  ReplacedValues,
} from "./types";

type Audit = Omit<CustomizationAuditEntry, "revision">;
type PublicationAudit = Audit | readonly Audit[];

export type FieldSetPublication = {
  fieldId: string;
  create: () => GlobalSet;
};

export class CustomizationConflictError extends ConflictError {
  override name = "CustomizationConflictError";
  /** The storage throws it and the service catches it, and both can be of different bundles. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    return isAppError(value) && value.name === "CustomizationConflictError";
  }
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
  /** The sets fields can take their values from; replaced as a whole, like the modules. */
  globalSets?(orgId: string): GlobalSets;
  /** Every module the organization has. */
  moduleNames?(orgId: string): readonly string[];
  replaceGlobalSet?(orgId: string, id: string, next: GlobalSet | undefined): void;
  /** Adapts the records to a publication, in the same commit; runs after `replace`. */
  published?(
    orgId: string,
    module: string,
    before: EffectiveModuleDefinition,
    after: EffectiveModuleDefinition,
    patch: Pick<CustomizationPatch, "renumber" | "replaceValues">,
  ): void;
  /** Rewrites the record state and checks outside definitions in the same commit. */
  renameField?(orgId: string, rename: FieldRename): void;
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

/** A resolved module and the sets it was resolved with; another set makes it stale. */
interface Resolved {
  effective: EffectiveModuleDefinition;
  sets: readonly (readonly [string, GlobalSet | undefined])[];
}

export interface SetField {
  module: string;
  field: CustomizationField;
}

/** What a changed global set asks of one module with a field on it. */
export interface SetPublication {
  module: string;
  revision: CustomizationRevision;
  patch: CustomizationPatch;
}

/** A deleted field leaves its global set and keeps the values it had, for when it comes back. */
function retiredField(
  field: CustomizationField,
  patched: CustomizationSnapshot["fieldPatches"][string] | undefined,
  before: EffectiveModuleDefinition,
): CustomizationField {
  const { globalSet: _, ...own } = field;
  const { globalSet: __, ...properties } = patched ?? {};
  const current = before.fields.find(({ id }) => id === field.id);
  return {
    ...{ ...own, ...properties, lifecycle: "retired" },
    ...(current?.historyTracking
      ? { historyTracking: { ...current.historyTracking, enabled: false } }
      : {}),
    ...(current?.globalSet && current.picklist
      ? { picklist: current.picklist, defaultValue: current.defaultValue ?? null }
      : {}),
  };
}

function withReplacedChildren(
  dependency: FieldDependencyDefinition,
  replaced: Readonly<Record<string, string>> = {},
): FieldDependencyDefinition {
  const values = Object.entries(dependency.values).map(
    ([parent, children]) =>
      [parent, [...new Set(children.map((child) => replaced[child] ?? child))]] as const,
  );
  return { ...dependency, values: Object.fromEntries(values) };
}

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
    replaced: ReplacedValues,
    renamed?: ReadonlyMap<string, EffectiveModuleDefinition>,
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
  private resolved = new WeakMap<CustomizationSnapshot, Resolved>();
  private readonly untouched = new Map<string, Resolved>();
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

  /** What the organization changed, by module. */
  customizations(orgId: string): ReadonlyMap<string, StoredCustomization> {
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
    const sets = this.globalSets(orgId);
    if (cached?.sets.every(([id, set]) => sets?.get(id) === set))
      return this.withFeatures(orgId, cached.effective);
    const snapshot = this.snapshot(orgId, module);
    const effective = resolveEffectiveModule(
      yieldedBaseline(baseline, snapshot.fields),
      snapshot,
      sets,
    );
    const used = new Set(effective.fields.flatMap(({ globalSet }) => globalSet ?? []));
    const entry = { effective, sets: [...used].map((id) => [id, sets?.get(id)] as const) };
    if (stored) this.resolved.set(stored, entry);
    else this.untouched.set(module, entry);
    return this.withFeatures(orgId, effective);
  }

  /** The global sets of the organization, the ready ones included. */
  globalSets(orgId: string): GlobalSets | undefined {
    return this.storage.globalSets?.(orgId);
  }

  /** The fields that take their values from a global set, by set. */
  fieldsOnSets(orgId: string): ReadonlyMap<string, readonly SetField[]> {
    const found = new Map<string, SetField[]>();
    for (const module of this.storage.moduleNames?.(orgId) ?? this.customizedModules(orgId)) {
      if (!this.organizationHas(orgId, module)) continue;
      for (const field of this.readEffectiveSync(orgId, module).fields)
        if (field.globalSet)
          found.set(field.globalSet, [...(found.get(field.globalSet) ?? []), { module, field }]);
    }
    return found;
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
    // A field of the organization keeps its name, also while it is retired: ours steps aside.
    const taken = new Set(
      [...this.snapshot(orgId, effective.apiName).fields, ...effective.fields].map(
        ({ apiName }) => apiName,
      ),
    );
    const own = added.map((field) =>
      taken.has(field.apiName) ? { ...field, apiName: `${field.apiName}__s` } : field,
    );
    const result = { ...effective, fields: [...effective.fields, ...own] };
    this.featured.set(effective, { added, result });
    return result;
  }

  async applyPatch(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    input: CustomizationPatch,
    audit?: PublicationAudit,
    /** Compares the patch with other modules in the commit itself, where nothing can come between. */
    guard?: () => void,
    fieldSets: readonly FieldSetPublication[] = [],
    /** Runs after the definition's existing validation and before it is published. */
    beforePublish?: () => void,
  ): Promise<EffectiveModuleDefinition> {
    if (this.storage.open) await this.storage.open(orgId);
    return this.storage.transact(orgId, () => {
      guard?.();
      if (!fieldSets.length) {
        const publish = this.prepare(orgId, module, expectedRevision, input, audit);
        beforePublish?.();
        return publish();
      }

      const before = this.readEffectiveSync(orgId, module);
      if (before.revision !== expectedRevision)
        throw new CustomizationConflictError(expectedRevision, before.revision);
      const fieldPatches = { ...input.fieldPatches };
      const added: string[] = [];
      try {
        for (const { fieldId, create } of fieldSets) {
          if (!this.storage.replaceGlobalSet)
            invalid("The organization cannot create a global set.");
          const set = create();
          if (this.globalSets(orgId)?.has(set.id)) invalid("The global set already exists.");
          this.storage.replaceGlobalSet(orgId, set.id, set);
          added.push(set.id);
          const properties = fieldPatches[fieldId];
          const field = before.fields.find(({ id }) => id === fieldId);
          fieldPatches[fieldId] = {
            ...properties,
            globalSet: set.id,
            picklist: noneOf(properties?.picklist ?? field?.picklist),
          };
        }
        const publish = this.prepare(
          orgId,
          module,
          expectedRevision,
          { ...input, fieldPatches },
          audit,
          before,
        );
        beforePublish?.();
        return publish();
      } catch (error) {
        for (const id of added) this.storage.replaceGlobalSet?.(orgId, id, undefined);
        throw error;
      }
    });
  }

  async renameField(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    fieldId: string,
    apiName: string,
    hiddenModules: readonly string[],
    audit: Omit<CustomizationAuditEntry, "revision">,
  ): Promise<EffectiveModuleDefinition> {
    await this.storage.open?.(orgId);
    return this.storage.transact(orgId, () => {
      const previous = this.snapshot(orgId, module);
      if (previous.revision !== expectedRevision)
        throw new CustomizationConflictError(expectedRevision, previous.revision);
      const field = previous.fields.find(
        ({ id, lifecycle }) => id === fieldId && lifecycle === "active",
      );
      if (!field)
        throw refusal("apiName", "Only active custom fields can be renamed.", "fieldProtected");
      const before = this.readEffectiveSync(orgId, module);
      if (field.apiName === apiName) return before;
      const address = isAddress(field);
      const max = address ? MAX_ADDRESS_API_NAME : MAX_FIELD_API_NAME;
      if (apiName.length > max)
        throw refusal("apiName", "The API name is too long.", "fieldNameLength", {
          max: String(max),
        });

      const names = new Map([[field.apiName, apiName]]);
      if (address)
        for (const part of ADDRESS_PART_ORDER)
          names.set(addressPartName(field.apiName, part), addressPartName(apiName, part));
      const fieldIds = new Set([fieldId, ...addressPartsOf(field).map(({ id }) => id)]);
      const destinations = new Set(names.values());
      const folded = new Set([...destinations].map((name) => name.toLowerCase()));
      const baseline = this.baseline(module);
      if (
        [...destinations].some((name) => isReservedFieldName(name) || name in Object.prototype) ||
        [...baseline.reservedApiNames, ...baseline.externalCriteriaFields].some((name) =>
          address ? folded.has(name.toLowerCase()) : destinations.has(name),
        )
      )
        throw refusal("apiName", "This API name is reserved.", "fieldNameReserved");
      if (!fieldApiNameSchema.safeParse(apiName).success)
        throw refusal("apiName", "This API name has invalid characters.", "fieldNameFormat");
      // The resolver compares all address names case-insensitively, including those of retired fields.
      const known = [
        ...baseline.fields,
        ...previous.fields,
        ...previous.fields.flatMap(addressPartsOf),
        ...before.fields,
      ];
      if (
        known.some(
          (other) =>
            !fieldIds.has(other.id) &&
            (address || isAddress(other) || other.addressPart
              ? folded.has(other.apiName.toLowerCase())
              : destinations.has(other.apiName)),
        )
      )
        throw refusal("apiName", "The module already has this API name.", "fieldNameTaken");
      if (!this.storage.renameField || !this.publicationGuard)
        invalid("Field renames require coordinated record storage.");
      // Channel access can already have been evaluated against the field's old name.
      if (before.fields.some((candidate) => fieldIds.has(candidate.id) && candidate.health))
        throw refusal("apiName", "This field is marked as health data.", "fieldRenamePolicy", {
          policy: "compliance",
          policyName: "Personal Data Settings",
        });
      const rename = { module, fieldIds, names, hiddenModules };
      const stored = new Map(this.storage.modules(orgId));
      const definitions = new Map<string, EffectiveModuleDefinition>();
      for (const [owner, entry] of stored) {
        const { relatedListColumns, relatedListSorts } = entry.snapshot;
        const listKeys =
          relatedListColumns || relatedListSorts
            ? renamedRelatedListKeys(owner, module, field, apiName, before.fields)
            : undefined;
        const candidate = renamedDefinition(entry.snapshot, owner, rename, listKeys, (sort) =>
          renamedOrder(sort, owner, rename, (listed) =>
            this.organizationHas(orgId, listed)
              ? this.readEffectiveSync(orgId, listed).fields
              : undefined,
          ),
        );
        if (candidate === entry.snapshot) continue;
        if (this.organizationHas(orgId, owner)) {
          const effective = resolveEffectiveModule(
            yieldedBaseline(this.baseline(owner), candidate.fields),
            candidate,
            this.globalSets(orgId),
          );
          definitions.set(owner, this.withFeatures(orgId, effective));
        }
        stored.set(
          owner,
          immutable(
            structuredClone({
              snapshot: candidate,
              audit:
                owner === module
                  ? [...entry.audit, { ...audit, revision: candidate.revision }]
                  : entry.audit,
            }),
          ),
        );
      }
      const after = definitions.get(module);
      if (!after) invalid("The field definition was not renamed.");
      this.publicationGuard(orgId, module, before, after, {}, definitions);
      this.storage.renameField(orgId, rename);
      this.storage.replace(orgId, stored);
      return after;
    });
  }

  /**
   * Changes a global set, or deletes it, together with every module that has a field on it. The
   * modules are all checked before the first one is stored.
   */
  async publishSet(
    orgId: string,
    /** Reads the state of the commit itself; `set` takes the place of the one there is. */
    change: () => {
      id: string;
      set: GlobalSet | undefined;
      modules: readonly SetPublication[];
    },
    audit: Omit<CustomizationAuditEntry, "revision">,
  ): Promise<void> {
    if (this.storage.open) await this.storage.open(orgId);
    return this.storage.transact(orgId, () => {
      const { id, set, modules } = change();
      const before = modules.map(({ module }) => this.readEffectiveSync(orgId, module));
      const previous = this.globalSets(orgId)?.get(id);
      this.storage.replaceGlobalSet?.(orgId, id, set);
      try {
        const publications = modules.map(({ module, revision, patch }, index) =>
          this.prepare(orgId, module, revision, patch, audit, before[index]),
        );
        for (const publish of publications) publish();
      } catch (error) {
        this.storage.replaceGlobalSet?.(orgId, id, previous);
        throw error;
      }
    });
  }

  /** Checks a publication; nothing changes before the returned function is called. */
  private prepare(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    input: CustomizationPatch,
    audit?: PublicationAudit,
    /** The definition so far, where a set that changes with it has been replaced already. */
    before: EffectiveModuleDefinition = this.readEffectiveSync(orgId, module),
  ): () => EffectiveModuleDefinition {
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
      fields: [...previous.fields, ...(patch.addFields ?? [])].map((field) =>
        patch.retireFields?.includes(field.id)
          ? retiredField(field, previous.fieldPatches[field.id], before)
          : patch.restoreFields?.includes(field.id)
            ? { ...field, lifecycle: "active" as const }
            : field,
      ),
      fieldPatches: Object.fromEntries(patches),
      ...(patch.layouts !== undefined ? { layouts: patch.layouts } : {}),
      ...(patch.views !== undefined ? { views: patch.views } : {}),
      ...(patch.conversionMapping !== undefined
        ? { conversionMapping: patch.conversionMapping }
        : {}),
      ...(patch.businessCard !== undefined ? { businessCard: patch.businessCard } : {}),
      ...(patch.relatedListColumns
        ? { relatedListColumns: { ...previous.relatedListColumns, ...patch.relatedListColumns } }
        : {}),
      ...(patch.relatedListSorts ? { relatedListSorts: patch.relatedListSorts } : {}),
      ...(patch.validationRules !== undefined ? { validationRules: patch.validationRules } : {}),
      ...(patch.layoutRules !== undefined ? { layoutRules: patch.layoutRules } : {}),
      ...(patch.fieldDependencies !== undefined
        ? { fieldDependencies: patch.fieldDependencies }
        : {}),
      ...(patch.pipelines !== undefined ? { pipelines: patch.pipelines } : {}),
    };
    // A version from before there were orders refuses the name, even with nothing under it.
    if (candidate.relatedListSorts && !Object.keys(candidate.relatedListSorts).length)
      delete candidate.relatedListSorts;
    const replaced = patch.replaceValues ?? {};
    if (candidate.fieldDependencies && patch.replaceValues)
      candidate.fieldDependencies = candidate.fieldDependencies.map((dependency) =>
        withReplacedChildren(dependency, replaced[dependency.child]),
      );
    return this.checked(orgId, module, candidate, audit, before, previous.fields, patch);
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
    /** The definition so far, where a set it uses has been replaced already. */
    before: EffectiveModuleDefinition = this.readEffectiveSync(orgId, module),
  ): EffectiveModuleDefinition {
    const { revision, baselineVersion, fields } = this.snapshot(orgId, module);
    const candidate = { ...definition, baselineVersion, revision: revision + 1 };
    // The other side may have had a field of such a name before the built-in one came.
    const own = [...fields, ...candidate.fields];
    return this.checked(orgId, module, candidate, audit, before, own, {}, true)();
  }

  /** What the organization has stored for a module; empty before its first change. */
  definition(orgId: string, module: string): CustomizationSnapshot {
    return this.snapshot(orgId, module);
  }

  private historySettings(
    orgId: string,
    module: string,
    candidate: CustomizationSnapshot,
    preserveNames: boolean,
  ): CustomizationSnapshot {
    const previous = this.snapshot(orgId, module);
    const baseline = this.baseline(module);
    const fields = new Map(
      [...baseline.fields, ...candidate.fields].map((field) => [field.id, field]),
    );
    if (
      !candidate.fields.some((field) => field.historyTracking) &&
      !Object.values(candidate.fieldPatches).some((patch) => patch.historyTracking)
    )
      return candidate;
    const taken = new Set<string>();
    const reserve = (snapshot: CustomizationSnapshot) => {
      for (const item of [...snapshot.fields, ...Object.values(snapshot.fieldPatches)]) {
        const name = item.historyTracking?.apiName;
        if (name) taken.add(name.toLowerCase());
      }
    };
    for (const [owner, { snapshot }] of this.storage.modules(orgId))
      if (owner !== module) reserve(snapshot);
    reserve(previous);
    const assign = (id: string, setting: NonNullable<CustomizationField["historyTracking"]>) => {
      const field = fields.get(id);
      const stage = module === "Deals" && field?.apiName === "Stage";
      if (
        !field ||
        field.encrypted ||
        (!stage && !supportsPicklistHistory(module, field.apiName, field.dataType)) ||
        baseline.capabilities.layouts === false ||
        baseline.capabilities.picklistHistory === false
      )
        throw refusal(
          "historyTracking",
          "This field cannot track picklist history.",
          "picklistHistoryField",
        );
      const former =
        previous.fieldPatches[id]?.historyTracking ??
        previous.fields.find((item) => item.id === id)?.historyTracking;
      const usable = (followed: string) => {
        const candidate = fields.get(followed);
        if (candidate?.lifecycle !== "active") return former?.fields.includes(followed) === true;
        return !candidate.encrypted;
      };
      if (
        new Set(setting.fields).size !== setting.fields.length ||
        setting.fields.length > (stage ? 6 : 10) ||
        setting.fields.filter((id) => fields.get(id)?.dataType === "ownerlookup").length > 5 ||
        setting.fields.some((id) => id === field.id || !usable(id))
      )
        throw refusal(
          "historyTracking",
          "Choose eligible fields for picklist history.",
          "picklistHistoryFields",
        );
      if (stage) {
        if (!setting.enabled)
          throw refusal(
            "historyTracking",
            "Deal stage history is always enabled.",
            "picklistHistoryStage",
          );
        return { ...setting, apiName: "DealHistory" };
      }
      // Keeping the same identity also keeps the rows when somebody renames the list.
      const supplied = setting.apiName;
      const apiName =
        former?.apiName ??
        (preserveNames &&
        supplied &&
        supplied !== "DealHistory" &&
        isPicklistHistoryModule(supplied) &&
        !taken.has(supplied.toLowerCase())
          ? supplied
          : historyApiName(setting.label, taken));
      taken.add(apiName.toLowerCase());
      return { ...setting, apiName };
    };
    return {
      ...candidate,
      fields: candidate.fields.map((field) =>
        field.historyTracking && !candidate.fieldPatches[field.id]?.historyTracking
          ? { ...field, historyTracking: assign(field.id, field.historyTracking) }
          : field,
      ),
      fieldPatches: Object.fromEntries(
        Object.entries(candidate.fieldPatches).map(([id, patch]) => [
          id,
          patch.historyTracking
            ? { ...patch, historyTracking: assign(id, patch.historyTracking) }
            : patch,
        ]),
      ),
    };
  }

  private checked(
    orgId: string,
    module: string,
    candidate: CustomizationSnapshot,
    audit: PublicationAudit | undefined,
    before: EffectiveModuleDefinition,
    /** The fields a later built-in field of the same name gives way to. */
    own: readonly CustomizationField[],
    patch: Pick<CustomizationPatch, "renumber" | "replaceValues"> = {},
    preserveHistoryNames = false,
  ): () => EffectiveModuleDefinition {
    candidate = this.historySettings(orgId, module, candidate, preserveHistoryNames);
    const effective = this.withFeatures(
      orgId,
      resolveEffectiveModule(
        yieldedBaseline(this.baseline(module), own),
        candidate,
        this.globalSets(orgId),
      ),
    );
    for (const id of patch.renumber?.fieldIds ?? [])
      if (!effective.fields.some((field) => field.id === id && field.autoNumber))
        invalid("Only auto number fields can be numbered again.");
    const enabled = effective.fields.filter(
      (field) =>
        field.historyTracking?.enabled && !(module === "Deals" && field.apiName === "Stage"),
    );
    if (enabled.length > (module === "Deals" ? 0 : 1))
      throw refusal(
        "historyTracking",
        "Only one picklist field can be tracked per module.",
        "picklistHistoryLimit",
      );
    this.publicationGuard?.(orgId, module, before, effective, patch.replaceValues ?? {});
    const entries = this.auditEntries(orgId, module);
    const added = (audit === undefined ? [] : "operation" in audit ? [audit] : audit).map((entry) =>
      parse(
        z.strictObject({
          actorId: z.string().min(1),
          operation: z.string().min(1),
          targetIds: z.array(z.string().min(1)),
          timestamp: z.iso.datetime(),
          revision: z.int().positive(),
        }),
        { ...entry, revision: candidate.revision },
      ),
    );
    const stored = immutable(
      structuredClone({ snapshot: candidate, audit: [...entries, ...added] }),
    );
    // Only publish a detached, fully validated snapshot. Failure above changes nothing.
    return () => {
      this.storage.replace(orgId, new Map(this.storage.modules(orgId)).set(module, stored));
      this.organizations.add(orgId);
      this.storage.published?.(orgId, module, before, effective, patch);
      return effective;
    };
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
      const effective = resolveEffectiveModule(
        yieldedBaseline(baseline, snapshot.fields),
        candidate,
        this.globalSets(orgId),
      );
      this.publicationGuard?.(
        orgId,
        baseline.apiName,
        this.readEffectiveSync(orgId, baseline.apiName),
        effective,
        {},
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
