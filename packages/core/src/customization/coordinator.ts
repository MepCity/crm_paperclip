import type { AsyncLocalStorage } from "node:async_hooks";
import { ConflictError, ForbiddenError, SchemaStaleError, ValidationError } from "../errors";
import type { FieldDefinition, RecordData, RecordWriteOptions } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { validateCriteria } from "../records/fixture/query";
import { assertUniqueFieldValues } from "../records/fixture/unique";
import { PIPELINE_FIELD_ID } from "../records/pipelines";
import { MAX_ROLLUP_CRITERIA, rollupFits, rollupSource } from "../records/rollup";
import { subformColumns, subformRows } from "../records/subform";
import type { OrgContext } from "../tenancy/types";
import type { InMemoryCustomizationAdapter } from "./memory";
import { atField, type RefusalKey, refusal, refusalAt } from "./refusals";
import { invalid } from "./resolver";
import type { EffectiveModuleDefinition, ReplacedValues } from "./types";

/** Opaque wire token, including the baseline version; clients compare only for equality. */
export function schemaRevision(schema: EffectiveModuleDefinition): string {
  return `${schema.baselineVersion}:${schema.revision}`;
}

export interface SchemaRecordSource {
  /** Includes recoverable rows for compatibility checks. Values never enter metadata. */
  records(): readonly RecordData[];
  /** Explicit inventory of non-layout/view dependencies. Unknown inventories fail closed. */
  dependencies(): { complete: boolean; fieldIds: readonly string[] };
  /** Names of saved views that stop working without the field. */
  usedBy?(apiName: string): readonly string[];
  /** Whether a rule for locking records asks for the field. */
  locksBy?(apiName: string): boolean;
  /** Names of the territories whose rules ask for the field. */
  territoriesBy?(apiName: string): readonly string[];
}

/** A field of the module, or a column of a subform, which has no identity of its own. */
type StoredField = FieldDefinition & { id?: string };

/**
 * Stored values must stay valid under changed constraints. `required` is no such constraint: it
 * binds later saves, so records without a value do not block it.
 */
function assertStoredValuesFit(
  before: { fields: readonly StoredField[] },
  after: { fields: readonly StoredField[] },
  rows: readonly RecordData[],
  /** Options whose records move to another one in the same commit. */
  replaced: ReplacedValues = {},
): void {
  for (const field of after.fields) {
    const previous = before.fields.find((candidate) => candidate.apiName === field.apiName);
    const valuesOf = (record: RecordData) => {
      const value = record.fields[field.apiName];
      return Array.isArray(value) ? value : [value];
    };
    const refuse = (message: string, code: RefusalKey, values?: Record<string, string>): never => {
      throw refusal(field.apiName, message, code, values);
    };
    if (field.subform && previous?.subform && field.subform !== previous.subform) {
      const [old, next] = [subformColumns(previous), subformColumns(field)];
      for (const column of next) {
        const was = old.find((candidate) => candidate.apiName === column.apiName);
        if (
          was &&
          (was.dataType !== column.dataType ||
            was.lookup?.module !== column.lookup?.module ||
            was.readOnly !== column.readOnly)
        )
          refuse("The type of a column is fixed.", "subformColumnType", { field: column.label });
      }
      // The rows hold no value of a column that is new or worked out.
      const kept = next.filter((column) => old.some(({ apiName }) => apiName === column.apiName));
      const cells = rows.flatMap((row) =>
        subformRows(row.fields[field.apiName]).map((fields) => ({ id: row.id, fields })),
      );
      if (cells.length)
        atField(field.id ?? field.apiName, () =>
          assertStoredValuesFit({ fields: old }, { fields: kept }, cells),
        );
    }
    if (field.maxLength !== undefined && field.maxLength !== previous?.maxLength) {
      const limit = field.maxLength;
      if (rows.some((row) => valuesOf(row).some((v) => typeof v === "string" && v.length > limit)))
        refuse("Stored values are longer than this limit.", "storedTooLong");
    }
    // Deals closed in a pipeline that is deleted keep its name; the service moves the others.
    if (field.picklist && previous?.picklist !== field.picklist && field.id !== PIPELINE_FIELD_ID) {
      const offered = new Set(field.picklist.map((option) => option.storedValue));
      // Values that never were options (imports, open lists) are not lost by this change.
      const dropped = new Set(
        previous
          ? previous.picklist?.map((o) => o.storedValue).filter((value) => !offered.has(value))
          : rows
              .flatMap(valuesOf)
              .filter((v): v is string => typeof v === "string" && !offered.has(v)),
      );
      for (const [value, next] of Object.entries(replaced[field.id ?? ""] ?? {})) {
        if (!offered.has(next))
          refuse(`Unknown replacement of "${value}".`, "globalSetReplacement", { option: value });
        dropped.delete(value);
      }
      const used = rows.flatMap(valuesOf).find((v) => typeof v === "string" && dropped.has(v));
      if (used !== undefined)
        refuse(`Records still use the option "${used}".`, "optionInUse", {
          option: String(used),
        });
    }
  }
  for (const field of after.fields) {
    if (!field.unique || before.fields.find((f) => f.apiName === field.apiName)?.unique) continue;
    try {
      assertUniqueFieldValues([field], rows);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // A reason to give up or tidy the records, not a clash with somebody else's change.
      throw refusal(field.apiName, "Several records hold the same value.", "storedRepeated");
    }
  }
}

type WriteScope = { orgId: string; revisions: ReadonlyMap<string, string> };

/**
 * The component catalogue runs the fixture records in the browser, which has no async context;
 * there is one writer, so the revision needs no second check at the commit. Looked up at run time
 * because a static import would break the client bundle.
 */
function writeScopes(): AsyncLocalStorage<WriteScope> | undefined {
  const hooks = globalThis.process?.getBuiltinModule?.("node:async_hooks");
  return hooks && new hooks.AsyncLocalStorage<WriteScope>();
}

/** Single-process coordinator. Publication and record commit contain no await. */
export class InMemorySchemaCoordinator {
  private readonly sources = new Map<string, Map<string, SchemaRecordSource>>();
  private readonly writes = writeScopes();
  private committing = false;

  constructor(
    readonly metadata: InMemoryCustomizationAdapter,
    private readonly sourceOf?: (orgId: string, module: string) => SchemaRecordSource | undefined,
  ) {
    metadata.setPublicationGuard((orgId, module, before, after, replaced, renamed) => {
      if (this.committing) invalid("Cannot publish metadata during a record commit.");
      const source = this.sources.get(orgId)?.get(module) ?? this.sourceOf?.(orgId, module);
      if (!source) invalid("Record compatibility source is not registered.");
      if (renamed) {
        this.assertRollups(orgId, module, after, renamed);
        return;
      }
      const removed = before.fields.filter((field) => !after.fields.some((f) => f.id === field.id));
      if (removed.length) {
        const dependencies = source.dependencies();
        const blocked = removed.find(
          (f) => !dependencies.complete || dependencies.fieldIds.includes(f.id),
        );
        if (blocked)
          atField(blocked.id, () =>
            invalid("Field has active or unknown dependencies.", "usedElsewhere"),
          );
        for (const field of removed) {
          const views = source.usedBy?.(field.apiName) ?? [];
          if (views.length)
            throw refusal(
              field.apiName,
              `Used by these views: ${views.join(", ")}.`,
              "usedByViews",
              { views: views.join(", ") },
            );
          if (source.locksBy?.(field.apiName))
            throw refusal(field.apiName, "Used by a record locking rule.", "usedByLocking");
          const territories = source.territoriesBy?.(field.apiName) ?? [];
          if (territories.length)
            throw refusal(
              field.apiName,
              `Used by the rules of these territories: ${territories.join(", ")}.`,
              "usedByTerritories",
              { territories: territories.join(", ") },
            );
        }
      }
      this.assertRollups(orgId, module, after);
      assertStoredValuesFit(before, after, source.records(), replaced);
    });
  }

  /** The rollups of the module and those of others that read its records have to stay right. */
  private assertRollups(
    orgId: string,
    module: string,
    after: EffectiveModuleDefinition,
    renamed?: ReadonlyMap<string, EffectiveModuleDefinition>,
  ): void {
    const definition = (name: string) =>
      name === module
        ? after
        : this.metadata.organizationHas(orgId, name)
          ? (renamed?.get(name) ?? this.read(orgId, name))
          : undefined;
    for (const parent of new Set([module, ...this.metadata.customizedModules(orgId)]))
      for (const field of definition(parent)?.fields ?? []) {
        const { rollup } = field;
        if (!rollup || (parent !== module && rollup.module !== module)) continue;
        const children = definition(rollup.module)?.fields ?? [];
        if (!rollupFits(field, parent, children)) {
          if (parent === module && rollup.module !== module)
            throw refusalAt(field.id, "rollup", "Unusable fields.", "rollupMisfit", {
              field: field.label,
            });
          throw refusal("rollup", "Used by a rollup.", "usedByRollup", {
            field: field.label,
            module: definition(parent)?.pluralLabel ?? parent,
          });
        }
        if (!rollup.criteria) continue;
        try {
          if (criteriaRows(rollup.criteria).length > MAX_ROLLUP_CRITERIA) throw new Error();
          validateCriteria(
            rollup.criteria,
            new Map(rollupSource(rollup, children).map((child) => [child.apiName, child])),
          );
        } catch {
          throw refusalAt(field.id, "rollup", "Unusable conditions.", "rollupCriteria", {
            field: field.label,
          });
        }
      }
  }

  register(orgId: string, module: string, source: SchemaRecordSource): void {
    const modules = this.sources.get(orgId) ?? new Map();
    if (modules.has(module)) return;
    modules.set(module, source);
    this.sources.set(orgId, modules);
  }

  read(orgId: string, module: string): EffectiveModuleDefinition {
    return this.metadata.readEffectiveSync(orgId, module);
  }

  async run<T>(
    context: OrgContext,
    modules: readonly string[],
    options: RecordWriteOptions | undefined,
    write: () => Promise<T>,
  ): Promise<T> {
    const revisions = new Map<string, string>();
    for (const module of new Set(modules)) {
      const actual = this.metadata.revision(context.orgId, module);
      const expected =
        typeof options?.expectedRevision === "string"
          ? modules.length === 1
            ? options.expectedRevision
            : undefined
          : options?.expectedRevision?.[module];
      // Callers without a form (automation, API clients) are validated against the current
      // schema; the revision below still stops a publication between validation and commit.
      if (expected !== undefined && expected !== actual) throw new SchemaStaleError(actual);
      revisions.set(module, actual);
    }
    return this.writes ? this.writes.run({ orgId: context.orgId, revisions }, write) : write();
  }

  /** Repeats a read that a publication overlapped, so one answer never mixes two schemas. */
  async readConsistently<T>(orgId: string, read: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const version = this.metadata.version(orgId);
      const result = await read();
      if (version === this.metadata.version(orgId)) return result;
      if (attempt === 3) throw new SchemaStaleError("changing");
    }
  }

  commit<T>(orgId: string, write: () => T): T {
    const active = this.writes?.getStore();
    // Recovery resolves current metadata inside its synchronous transaction.
    if (active) {
      if (active.orgId !== orgId) throw new ForbiddenError();
      for (const [module, expected] of active.revisions) {
        const actual = this.metadata.revision(orgId, module);
        if (actual !== expected) throw new SchemaStaleError(actual);
      }
    }
    if (this.committing) throw new ValidationError({ schema: ["Nested record commit."] });
    this.committing = true;
    try {
      return write();
    } finally {
      this.committing = false;
    }
  }
}
