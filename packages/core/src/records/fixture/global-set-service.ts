import { z } from "zod";
import { closedSetups } from "../../access/team-setup";
import { type AccessLoader, adminPermitted, configures } from "../../access-gate";
import { schemaRevision } from "../../customization/coordinator";
import { MAX_OPTION_LENGTH, PICKLIST_COLORS } from "../../customization/field-types";
import {
  COUNTRY_SET,
  canUseSet,
  type GlobalSet,
  joinedValues,
  MAX_GLOBAL_SETS,
  MAX_SET_NAME,
  MAX_UNUSED_VALUES,
  noneOf,
  READY_SETS,
  replacedDefault,
  STATE_SET,
  valueLimit,
  withoutNone,
} from "../../customization/global-sets";
import type { InMemoryCustomizationAdapter, SetField } from "../../customization/memory";
import { refusal, usedRefusal } from "../../customization/refusals";
import type { FieldUse } from "../../customization/service";
import type { CustomizationField, CustomizationPatch } from "../../customization/types";
import { ForbiddenError, NotFoundError, SchemaStaleError } from "../../errors";
import { apiNameOf } from "../../kiosks/model";
import type { OrgContext } from "../../tenancy/types";
import { foldCase, sameText } from "../../text";
import type { PicklistOption, RecordData } from "../contract";
import { NO_CHOICE } from "../field-dependencies";
import { fieldUses } from "./field-uses";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";

const text = (max: number) => z.string().trim().min(1).max(max);
const MAX_VALUE = MAX_OPTION_LENGTH;
const MAX_DESCRIPTION = 500;
const color = z.enum(PICKLIST_COLORS).optional();
const setInput = z.strictObject({
  name: text(MAX_SET_NAME),
  description: z.string().trim().max(MAX_DESCRIPTION).default(""),
  values: z.array(
    z.strictObject({
      /** What the records hold; absent for a new value. */
      value: z.string().min(1).optional(),
      label: text(MAX_VALUE),
      color,
    }),
  ),
  unused: z
    .array(z.strictObject({ value: z.string().min(1), label: text(MAX_VALUE), color }))
    .default([]),
  alphabetical: z.boolean().default(false),
  colors: z.boolean().default(false),
  /** By removed value, the one that takes its place in the records; a new one by its name. */
  replace: z.record(z.string(), z.string().min(1)).default({}),
});
export type GlobalSetInput = z.input<typeof setInput>;
type SetInput = z.output<typeof setInput>;

export interface GlobalSetUse {
  module: string;
  /** The plural the organization calls it by. */
  label: string;
  fields: readonly { id: string; label: string }[];
}
export interface GlobalSetRow extends Omit<GlobalSet, "values" | "unused"> {
  /** Ready-made sets cannot be deleted. */
  ready: boolean;
  usedIn: readonly GlobalSetUse[];
}
export interface GlobalSetDetails extends GlobalSetRow {
  values: readonly PicklistOption[];
  unused: readonly PicklistOption[];
}
/** What stands in the way of taking a value away. */
export interface ValueImpact {
  value: string;
  label: string;
  /** Records that hold it, those of the recycle bin included. */
  records: number;
  /** Rules and other definitions that name it; these have to be changed first. */
  uses: readonly FieldUse[];
}

function parsed(input: unknown): SetInput {
  const result = setInput.safeParse(input);
  if (result.success) return result.data;
  const { path } = result.error.issues[0] ?? { path: [] };
  throw path[0] === "name"
    ? refusal("name", "Invalid name.", "globalSetName")
    : refusal(String(path[0] ?? "values"), "Invalid values.", "globalSetValues");
}

/** The values after a change. A name that comes back finds the value the records know it by. */
function settledValues(
  known: readonly PicklistOption[],
  { values, unused }: Pick<SetInput, "values" | "unused">,
  limit: number,
): Pick<GlobalSet, "values" | "unused"> {
  const byStored = new Map(known.map((option) => [option.storedValue, option]));
  const claimed = new Set(values.flatMap(({ value }) => value ?? []));
  const wrong = () => refusal("values", "Names repeat.", "globalSetValues");
  const option = (stored: string, label: string, shade: PicklistOption["color"]) => ({
    displayValue: label,
    storedValue: stored,
    ...(shade ? { color: shade } : {}),
  });
  const free = known.filter(({ storedValue }) => !claimed.has(storedValue));
  const next = values.map(({ value, label, color: shade }) => {
    if (value !== undefined) {
      if (!byStored.has(value)) throw wrong();
      return option(value, label, shade);
    }
    const back = free.find(({ displayValue }) => sameText(displayValue, label));
    if (back) return option(back.storedValue, label, shade ?? back.color);
    // A new name that a renamed value is stored under would mix the two up.
    if (known.some(({ storedValue }) => sameText(storedValue, label))) throw wrong();
    return option(label, label, shade);
  });
  const used = new Set(next.map(({ storedValue }) => storedValue));
  const rest = unused.filter(({ value }) => !used.has(value));
  if (rest.some(({ value }) => !byStored.has(value))) throw wrong();
  const kept = rest.map(({ value, label, color: shade }) => option(value, label, shade));
  const all = [...next, ...kept];
  const names = new Set(all.map(({ displayValue }) => foldCase(displayValue)));
  if (
    names.size !== all.length ||
    new Set(all.map(({ storedValue }) => storedValue)).size !== all.length ||
    names.has(foldCase(NO_CHOICE))
  )
    throw wrong();
  if (!next.length) throw refusal("values", "No values.", "globalSetEmpty");
  if (next.length > limit)
    throw refusal("values", "Too many values.", "globalSetValueLimit", { max: String(limit) });
  if (kept.length > MAX_UNUSED_VALUES)
    throw refusal("unused", "Too many unused values.", "globalSetUnusedLimit", {
      max: String(MAX_UNUSED_VALUES),
    });
  return { values: next, unused: kept };
}

/**
 * The lists of values that pick lists of several modules share (`admin.moduleCustomization`). A
 * change is one commit with the records and the definitions of every module that uses the set.
 */
export class GlobalSetService {
  constructor(
    private readonly context: OrgContext,
    private readonly access?: AccessLoader,
    private readonly options: {
      now?: () => Date;
      /** What names one of the values of a field. */
      usesOf?: (
        module: string,
        fieldId: string,
        values: readonly string[],
      ) => Promise<readonly FieldUse[]>;
    } = {},
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /**
   * `closed` are the team modules the person does not set up: a set names none of them, but still
   * holds on to what they use (ADR 0046).
   */
  private async open(): Promise<{
    store: FixtureStore;
    metadata: InMemoryCustomizationAdapter;
    closed: ReadonlySet<string>;
  }> {
    if (!(await adminPermitted(this.context, "moduleCustomization", this.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    const closed = this.access ? await closedSetups(this.context, this.access) : new Set<string>();
    return { ...(await this.opened()), closed };
  }

  private async opened(): Promise<{ store: FixtureStore; metadata: InMemoryCustomizationAdapter }> {
    await openRecordStore(this.context, () => this.now());
    const store = readyStore(this.context, () => this.now());
    if (!store) throw new Error("Organization records are not open.");
    return { store, metadata: (store.schema ?? fixtureSchemaCoordinator()).metadata };
  }

  private existing(metadata: InMemoryCustomizationAdapter, id: string): GlobalSet {
    const set = metadata.globalSets(this.context.orgId)?.get(id);
    if (!set) throw new NotFoundError("Global set not found.");
    return set;
  }

  private usedIn(
    metadata: InMemoryCustomizationAdapter,
    fields: readonly SetField[] = [],
    closed: ReadonlySet<string> = new Set(),
  ): GlobalSetUse[] {
    const modules = new Set(fields.map(({ module }) => module).filter((name) => !closed.has(name)));
    return [...modules].map((module) => ({
      module,
      label: metadata.readEffectiveSync(this.context.orgId, module).pluralLabel,
      fields: fields
        .filter((item) => item.module === module)
        .map(({ field }) => ({ id: field.id, label: field.label })),
    }));
  }

  /** Every set, the ready-made ones first and the others by name. */
  async list(): Promise<GlobalSetRow[]> {
    const { metadata, closed } = await this.open();
    const users = metadata.fieldsOnSets(this.context.orgId);
    const sets = [...(metadata.globalSets(this.context.orgId)?.values() ?? [])];
    return sets
      .map(({ values: _, unused: __, ...set }) => ({
        ...set,
        ready: READY_SETS.has(set.id),
        usedIn: this.usedIn(metadata, users.get(set.id), closed),
      }))
      .sort((a, b) => Number(b.ready) - Number(a.ready));
  }

  async read(id: string): Promise<GlobalSetDetails> {
    const { metadata, closed } = await this.open();
    const users = metadata.fieldsOnSets(this.context.orgId).get(id);
    return {
      ...this.existing(metadata, id),
      ready: READY_SETS.has(id),
      usedIn: this.usedIn(metadata, users, closed),
    };
  }

  private usesOf(module: string, fieldId: string, values: readonly string[]) {
    return (
      this.options.usesOf?.(module, fieldId, values) ??
      fieldUses(this.context, module, fieldId, { values })
    );
  }

  private async impacts(
    store: FixtureStore,
    fields: readonly SetField[],
    options: readonly PicklistOption[],
  ): Promise<ValueImpact[]> {
    if (!options.length) return [];
    const values = options.map(({ storedValue }) => storedValue);
    const counts = new Map(values.map((value) => [value, 0]));
    const uses = new Map<string, FieldUse[]>();
    for (const module of new Set(fields.map((item) => item.module))) {
      const own = fields.filter((item) => item.module === module).map(({ field }) => field);
      const { records, deletedRecords } = store.modules.get(module) ?? {};
      const rows: RecordData[] = [
        ...(records?.values() ?? []),
        ...(deletedRecords?.values() ?? []),
      ];
      for (const row of rows)
        for (const value of new Set(own.flatMap(({ apiName }) => row.fields[apiName])))
          if (typeof value === "string" && counts.has(value))
            counts.set(value, (counts.get(value) ?? 0) + 1);
      for (const { id } of own) {
        if (!(await this.usesOf(module, id, values)).length) continue;
        for (const value of values)
          uses.set(value, [
            ...(uses.get(value) ?? []),
            ...(await this.usesOf(module, id, [value])),
          ]);
      }
    }
    return options.map(({ storedValue, displayValue }) => ({
      value: storedValue,
      label: displayValue,
      records: counts.get(storedValue) ?? 0,
      uses: [
        ...new Map((uses.get(storedValue) ?? []).map((use) => [JSON.stringify(use), use])).values(),
      ],
    }));
  }

  /** What records and definitions ask for before these values can be taken away. */
  async impact(id: string, values: readonly string[]): Promise<ValueImpact[]> {
    const { store, metadata, closed } = await this.open();
    const set = this.existing(metadata, id);
    const fields = metadata.fieldsOnSets(this.context.orgId).get(id) ?? [];
    return this.impacts(
      store,
      fields.filter(({ module }) => !closed.has(module)),
      set.values.filter(({ storedValue }) => values.includes(storedValue)),
    );
  }

  /** The values of a field that need another one, or a change elsewhere, before it joins a set. */
  async joinImpact(module: string, fieldId: string, id: string): Promise<ValueImpact[]> {
    // Whoever sets up the module chooses what its fields offer, in a team module as well.
    const may = this.access
      ? configures(await this.access(this.context), module)
      : await adminPermitted(this.context, "moduleCustomization");
    if (!may) throw new ForbiddenError(undefined, "permission_denied");
    const { store, metadata } = await this.opened();
    const set = this.existing(metadata, id);
    const field = this.fieldOf(metadata, module, fieldId);
    const joined = joinedValues(field.picklist, set);
    const named = new Set(
      joined.flatMap(({ option, to }) => (to === undefined ? [] : [option.storedValue])),
    );
    const impacts = await this.impacts(
      store,
      [{ module, field }],
      joined.map(({ option }) => option),
    );
    return impacts.flatMap((impact) => {
      const records = named.has(impact.value) ? 0 : impact.records;
      return records || impact.uses.length ? [{ ...impact, records }] : [];
    });
  }

  private fieldOf(metadata: InMemoryCustomizationAdapter, module: string, fieldId: string) {
    const { fields } = metadata.readEffectiveSync(this.context.orgId, module);
    const field = fields.find(({ id }) => id === fieldId);
    if (!field) throw new NotFoundError("Field not found.");
    return field;
  }

  private assertName(metadata: InMemoryCustomizationAdapter, name: string, id?: string): void {
    const sets = [...(metadata.globalSets(this.context.orgId)?.values() ?? [])];
    if (sets.some((set) => set.id !== id && sameText(set.name, name)))
      throw refusal("name", "The name is taken.", "globalSetName");
    if (id === undefined && sets.length - READY_SETS.size >= MAX_GLOBAL_SETS)
      throw refusal("name", "Too many sets.", "globalSetLimit", { max: String(MAX_GLOBAL_SETS) });
  }

  private newId(metadata: InMemoryCustomizationAdapter, name: string): string {
    const taken = metadata.globalSets(this.context.orgId);
    const base = apiNameOf(name.replace(/ı/g, "i")) || "Set";
    let id = base;
    for (let count = 1; taken?.has(id); count++) id = `${base}_${count}`;
    return id;
  }

  private stamped(set: Omit<GlobalSet, "revision">, before?: GlobalSet): GlobalSet {
    const by = this.context.userId;
    const at = this.now().toISOString();
    return {
      ...set,
      ...(before ? {} : { createdBy: by, createdTime: at }),
      revision: (before?.revision ?? 0) + 1,
      modifiedBy: by,
      modifiedTime: at,
    };
  }

  private audit(operation: string, targetIds: string[]) {
    return {
      actorId: this.context.userId,
      operation,
      targetIds,
      timestamp: this.now().toISOString(),
    };
  }

  async create(input: unknown): Promise<string> {
    const value = parsed(input);
    const { metadata } = await this.open();
    let id = "";
    await metadata.publishSet(
      this.context.orgId,
      () => {
        this.assertName(metadata, value.name);
        id = this.newId(metadata, value.name);
        const { name, description, alphabetical, colors } = value;
        const lists = settledValues([], { values: value.values, unused: [] }, valueLimit(id));
        return {
          id,
          set: this.stamped({ id, name, description, alphabetical, colors, ...lists }),
          modules: [],
        };
      },
      this.audit("globalSet.create", []),
    );
    return id;
  }

  /** Changes a set and, in the same commit, every field, record and mapping that follows it. */
  async save(id: string, revision: number, input: unknown): Promise<void> {
    const value = parsed(input);
    const { orgId } = this.context;
    const { store, metadata, closed } = await this.open();
    const planned = (current: GlobalSet) => {
      const known = [...current.values, ...current.unused];
      const lists = settledValues(known, value, valueLimit(id));
      const kept = new Set(lists.values.map(({ storedValue }) => storedValue));
      return { lists, gone: current.values.filter(({ storedValue }) => !kept.has(storedValue)) };
    };
    const { gone } = planned(this.existing(metadata, id));
    const fields = metadata.fieldsOnSets(orgId).get(id) ?? [];
    // An administrator changes these first; records and mappings follow by themselves.
    const [own, foreign] = [false, true].map((is) =>
      fields.filter(({ module }) => closed.has(module) === is),
    ) as [SetField[], SetField[]];
    const impacts = gone.length ? await this.impacts(store, own, gone) : [];
    const blocked = impacts.find(({ uses }) => uses.length);
    if (blocked) throw usedRefusal("values", "valueInUse", blocked.uses, { option: blocked.label });
    // Records or rules that nobody here can be told about would lose their value unnoticed.
    if (foreign.length && gone.length)
      if ((await this.impacts(store, foreign, gone)).some((one) => one.records || one.uses.length))
        throw refusal("values", "Used by a team module.", "globalSetTeam");
    await metadata.publishSet(
      orgId,
      () => {
        const current = this.existing(metadata, id);
        if (current.revision !== revision) throw new SchemaStaleError(String(current.revision));
        // The countries and the states are one entry of the list, under one name.
        const name = id === COUNTRY_SET || id === STATE_SET ? current.name : value.name;
        if (name !== current.name) this.assertName(metadata, name, id);
        const { lists, gone: removed } = planned(current);
        const offered = new Set(lists.values.map(({ storedValue }) => storedValue));
        const replace: Record<string, string> = {};
        for (const { storedValue, displayValue } of removed) {
          const chosen = value.replace[storedValue];
          if (chosen === undefined) continue;
          const next = offered.has(chosen)
            ? chosen
            : lists.values.find((option) => sameText(option.displayValue, chosen))?.storedValue;
          if (next === undefined)
            throw refusal("replace", "Unknown value.", "globalSetReplacement", {
              option: displayValue,
            });
          replace[storedValue] = next;
        }
        const { description, alphabetical, colors } = value;
        const set = this.stamped(
          { ...current, name, description, alphabetical, colors, ...lists },
          current,
        );
        const users = metadata.fieldsOnSets(orgId).get(id) ?? [];
        return {
          id,
          set,
          modules: [...new Set(users.map(({ module }) => module))].map((module) => ({
            module,
            revision: metadata.readEffectiveSync(orgId, module).revision,
            patch: replacementPatch(
              users.filter((item) => item.module === module),
              replace,
            ),
          })),
        };
      },
      this.audit("globalSet.save", [id]),
    );
  }

  async remove(id: string): Promise<void> {
    const { orgId } = this.context;
    const { metadata, closed } = await this.open();
    await metadata.publishSet(
      orgId,
      () => {
        this.existing(metadata, id);
        if (READY_SETS.has(id)) throw refusal("globalSet", "Ready-made.", "globalSetReady");
        const users = metadata.fieldsOnSets(orgId).get(id) ?? [];
        const shown = this.usedIn(metadata, users, closed);
        if (users.length && !shown.length)
          throw refusal("globalSet", "Used by a team module.", "globalSetTeam");
        if (users.length)
          throw refusal("globalSet", "In use.", "globalSetInUse", {
            uses: shown
              .map(({ label, fields }) => `${label} (${fields.map((f) => f.label).join(", ")})`)
              .join(", "),
          });
        return { id, set: undefined, modules: [] };
      },
      this.audit("globalSet.delete", [id]),
    );
  }

  /** Makes the values of a field a set of their own, which the field is the first to use. */
  async createFromField(
    module: string,
    fieldId: string,
    /** Of the module, as the caller last saw it. */
    revision: string,
    input: { name: string; description?: string },
  ): Promise<string> {
    const { orgId } = this.context;
    const { metadata, closed } = await this.open();
    if (closed.has(module)) throw new NotFoundError("Field not found.");
    let id = "";
    await metadata.publishSet(
      orgId,
      () => {
        const effective = metadata.readEffectiveSync(orgId, module);
        if (schemaRevision(effective) !== revision)
          throw new SchemaStaleError(schemaRevision(effective));
        const field = this.fieldOf(metadata, module, fieldId);
        const set = this.setFromField(metadata, field, input);
        id = set.id;
        return {
          id,
          set,
          modules: [
            {
              module,
              revision: effective.revision,
              patch: {
                fieldPatches: { [fieldId]: { globalSet: id, picklist: noneOf(field.picklist) } },
              },
            },
          ],
        };
      },
      this.audit("globalSet.createFromField", [fieldId]),
    );
    return id;
  }
  /** Authorizes a layout draft to create a set alongside its field in the same transaction. */
  async prepareFieldSets(module: string) {
    const { metadata, closed } = await this.open();
    if (closed.has(module)) throw new NotFoundError("Field not found.");
    return (field: CustomizationField, name: string) =>
      this.setFromField(metadata, field, { name });
  }

  private setFromField(
    metadata: InMemoryCustomizationAdapter,
    field: CustomizationField,
    input: { name: string; description?: string },
  ): GlobalSet {
    if (!canUseSet(field) || field.readOnly || field.globalSet)
      throw refusal("globalSet", "Unusable field.", "globalSetField");
    const options = withoutNone(field.picklist);
    const { name, description, values } = parsed({
      ...input,
      values: options.map(({ displayValue, color: shade }) => ({
        label: displayValue,
        ...(shade ? { color: shade } : {}),
      })),
    });
    this.assertName(metadata, name);
    const id = this.newId(metadata, name);
    const lists = settledValues(
      options,
      {
        values: values.map((one, index) => ({ ...one, value: options[index]?.storedValue })),
        unused: [],
      },
      valueLimit(id),
    );
    const colors = options.some((option) => option.color);
    return this.stamped({ id, name, description, alphabetical: false, colors, ...lists });
  }
}

/** What the fields of one module take over from a changed set; the values themselves they read. */
function replacementPatch(
  users: readonly SetField[],
  replace: Readonly<Record<string, string>>,
): CustomizationPatch {
  if (!Object.keys(replace).length) return {};
  const defaults = users.flatMap(({ field }) => {
    const next = replacedDefault(field.defaultValue, replace);
    return JSON.stringify(next) === JSON.stringify(field.defaultValue ?? null)
      ? []
      : [[field.id, { defaultValue: next }] as const];
  });
  return {
    replaceValues: Object.fromEntries(users.map(({ field }) => [field.id, replace])),
    ...(defaults.length ? { fieldPatches: Object.fromEntries(defaults) } : {}),
  };
}
