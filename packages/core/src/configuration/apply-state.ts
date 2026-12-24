import { type StoredBlueprint, stateOf, transitionsFrom } from "../blueprints/model";
import {
  COUNTRY_SET,
  type GlobalSet,
  MAX_GLOBAL_SETS,
  MAX_SET_FIELDS,
  READY_SETS,
  STATE_SET,
} from "../customization/global-sets";
import { refusal } from "../customization/refusals";
import { emptySnapshot, immutable } from "../customization/resolver";
import type {
  CustomizationField,
  CustomizationSnapshot,
  EffectiveModuleDefinition,
} from "../customization/types";
import { AppError, isAppError } from "../errors";
import type { RecordData } from "../records/contract";
import { bundleOf, madeModulesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { FixtureStore } from "../records/fixture/store";
import type { ModuleNamePair } from "../records/made-modules";
import { madeModuleNumber } from "../records/made-modules";
import { foldCase } from "../text";
import { ItemWriteError } from "./apply-tables";
import { type Item, type Items, itemId, knownSecrets } from "./items";
import { isModuleKind, STATE_KINDS } from "./kinds";
import { hasMark, type Json, type JsonObject, unmarked } from "./marks";

export interface StateWrite {
  orgId: string;
  actorId: string;
  now: Date;
  put: readonly Item[];
  remove: readonly Item[];
  current: Items;
  salt: string;
  /** Refuses names that another module is shown with. */
  assertModuleNames: (module: string, names: ModuleNamePair) => void;
}

type Draft = { -readonly [Key in keyof CustomizationSnapshot]: CustomizationSnapshot[Key] };
type Rule = { id: string };
const RULES = {
  validation_rule: "validationRules",
  layout_rule: "layoutRules",
  field_dependency: "fieldDependencies",
} as const;

const partKey = (item: Item) => item.key.slice(item.key.indexOf(":") + 1);

/** Changes one definition by one item. */
function put(draft: Draft, item: Item): void {
  const { kind } = item;
  const value = structuredClone(item.value) as JsonObject;
  if (kind === "module") {
    if (value.names) draft.moduleProperties = value.names as Draft["moduleProperties"] & object;
    else delete draft.moduleProperties;
  } else if (kind === "layout")
    draft.layouts = value.layouts as unknown as Draft["layouts"] & object;
  else if (kind === "conversion_mapping")
    draft.conversionMapping = value.mapping as Draft["conversionMapping"] & object;
  else if (kind === "business_card")
    draft.businessCard = value.card as unknown as Draft["businessCard"] & object;
  else if (kind === "pipelines")
    draft.pipelines = value.pipelines as unknown as Draft["pipelines"] & object;
  else if (kind === "field") {
    const id = partKey(item);
    const field = value.field as unknown as CustomizationField | null;
    if (field) {
      const at = draft.fields.findIndex((one) => one.id === id);
      draft.fields =
        at < 0
          ? [...draft.fields, field]
          : draft.fields.map((one) => (one.id === id ? field : one));
    }
    const { [id]: _old, ...others } = draft.fieldPatches;
    draft.fieldPatches = value.patch
      ? { ...others, [id]: value.patch as Draft["fieldPatches"][string] }
      : others;
  } else if (kind in RULES) {
    const list = RULES[kind as keyof typeof RULES];
    const rules = (draft[list] ?? []) as readonly Rule[];
    const rule = value.rule as unknown as Rule;
    const next = rules.some(({ id }) => id === rule.id)
      ? rules.map((one) => (one.id === rule.id ? rule : one))
      : [...rules, rule];
    Object.assign(draft, { [list]: next });
  }
}

function drop(draft: Draft, item: Item): void {
  const { kind } = item;
  if (kind === "module") delete draft.moduleProperties;
  else if (kind === "layout") delete draft.layouts;
  else if (kind === "conversion_mapping") delete draft.conversionMapping;
  else if (kind === "business_card") delete draft.businessCard;
  else if (kind === "pipelines") draft.pipelines = [];
  else if (kind === "field") {
    const id = partKey(item);
    draft.fields = draft.fields.filter((field) => field.id !== id);
    const { [id]: _gone, ...others } = draft.fieldPatches;
    draft.fieldPatches = others;
  } else if (kind in RULES) {
    const list = RULES[kind as keyof typeof RULES];
    const rules = (draft[list] ?? []) as readonly Rule[];
    Object.assign(draft, { [list]: rules.filter(({ id }) => id !== partKey(item)) });
  }
}

/** What records hold in fields that are gone; a later field of the same name starts empty. */
function forgetValues(store: FixtureStore, removed: readonly Item[]): void {
  const names = new Map<string, string[]>();
  for (const { kind, module, value } of removed) {
    const field = value.field as unknown as CustomizationField | null | undefined;
    if (kind === "field" && module && field)
      names.set(module, [...(names.get(module) ?? []), field.apiName]);
  }
  for (const [module, gone] of names) {
    const state = store.modules.get(module);
    if (!state) continue;
    const cleared = (records: Map<string, RecordData>): Map<string, RecordData> => {
      const next = new Map(records);
      for (const [id, record] of records) {
        if (!gone.some((name) => name in record.fields)) continue;
        const fields = Object.fromEntries(
          Object.entries(record.fields).filter(([name]) => !gone.includes(name)),
        );
        next.set(id, { ...record, fields });
      }
      return next;
    };
    store.modules = new Map(store.modules).set(module, {
      ...state,
      records: cleared(state.records),
      ...(state.deletedRecords ? { deletedRecords: cleared(state.deletedRecords) } : {}),
      ...(state.addedAutoNumbers
        ? {
            addedAutoNumbers: Object.fromEntries(
              Object.entries(state.addedAutoNumbers).filter(([name]) => !gone.includes(name)),
            ),
          }
        : {}),
    });
  }
}

const isSet = ({ kind }: Item) => kind === "global_set";
/** The modules with a field on a set that changes, as they were before it did. */
type Before = ReadonlyMap<string, EffectiveModuleDefinition>;

/**
 * Global sets stand before the fields that name them. A set of the organization's own goes only
 * after its fields have left it (`dropSets`); a ready-made one goes back to what it was here.
 */
function putSets(store: FixtureStore, write: StateWrite): Before {
  const port = fixtureCustomizationPort();
  const put = write.put.filter(isSet);
  const reset = write.remove.filter((item) => isSet(item) && READY_SETS.has(item.key));
  if (!put.length && !reset.length) return new Map();
  const users = port.fieldsOnSets(write.orgId);
  const before = new Map(
    [...put, ...reset]
      .flatMap(({ key }) => users.get(key) ?? [])
      .map(({ module }) => [module, port.readEffectiveSync(write.orgId, module)] as const),
  );
  const next = new Map(store.globalSets);
  for (const { key } of reset) next.delete(key);
  for (const item of put) {
    const old = next.get(item.key) as Json | undefined;
    next.set(item.key, immutable(stamped(item, old, write) as unknown as GlobalSet));
  }
  store.globalSets = next;
  return before;
}

/** Takes the other sets away and holds all of them to the rules of their own page. */
function dropSets(store: FixtureStore, write: StateWrite): void {
  const port = fixtureCustomizationPort();
  const [put, remove] = [write.put.filter(isSet), write.remove.filter(isSet)];
  if (!write.put.some(({ kind }) => kind === "field" || kind === "global_set") && !remove.length)
    return;
  const users = port.fieldsOnSets(write.orgId);
  const next = new Map(store.globalSets);
  for (const item of remove) {
    if (READY_SETS.has(item.key)) continue;
    const fields = users.get(item.key);
    if (fields?.length) {
      const uses = fields.map(({ field }) => field.label).join(", ");
      throw new ItemWriteError(
        item,
        true,
        refusal("globalSet", "In use.", "globalSetInUse", { uses }),
      );
    }
    next.delete(item.key);
  }
  if (remove.length) store.globalSets = next;
  const all = [...(port.globalSets(write.orgId)?.values() ?? [])];
  for (const item of put) {
    if (all.length - READY_SETS.size > MAX_GLOBAL_SETS)
      throw new ItemWriteError(
        item,
        false,
        refusal("name", "Too many sets.", "globalSetLimit", { max: String(MAX_GLOBAL_SETS) }),
      );
    // The countries and the states share their name.
    if (item.key === COUNTRY_SET || item.key === STATE_SET) continue;
    const name = foldCase(next.get(item.key)?.name ?? "");
    if (all.some((set) => set.id !== item.key && foldCase(set.name) === name))
      throw new ItemWriteError(item, false, refusal("name", "The name is taken.", "globalSetName"));
  }
  for (const item of write.put) {
    const { field, patch } = item.value as Record<string, { globalSet?: string } | null>;
    const id = item.kind === "field" && (patch?.globalSet ?? field?.globalSet);
    if (id && !READY_SETS.has(id) && (users.get(id)?.length ?? 0) > MAX_SET_FIELDS)
      throw new ItemWriteError(
        item,
        false,
        refusal("globalSet", "Too many fields.", "globalSetFieldLimit", {
          max: String(MAX_SET_FIELDS),
        }),
      );
  }
}

/** Writes the definitions of the modules. Modules name each other, so their order is found by trying. */
function applyModules(store: FixtureStore, write: StateWrite, before: Before): void {
  const port = fixtureCustomizationPort();
  const { orgId, actorId, now } = write;
  const work = new Map<string, { put: Item[]; remove: Item[] }>();
  const of = (module: string) => {
    const known = work.get(module) ?? { put: [], remove: [] };
    work.set(module, known);
    return known;
  };
  for (const item of write.put)
    if (isModuleKind(item.kind) && item.module) of(item.module).put.push(item);
  for (const item of write.remove)
    if (isModuleKind(item.kind) && item.module) of(item.module).remove.push(item);

  // Their records and rules have to fit the changed set too.
  for (const module of before.keys()) of(module);

  for (const [module, { put: items }] of work) {
    const number = madeModuleNumber(module);
    const own = items.find(({ kind }) => kind === "module");
    if (!number || !own) continue;
    const entry = store.made.get(module);
    const last = Math.max(0, ...madeModulesOf(store.made).map(([, one]) => one.position));
    store.made = new Map(store.made).set(module, {
      number,
      position: last + 1,
      createdBy: actorId,
      createdTime: now.toISOString(),
      ...entry,
      hidden: own.value.hidden === true,
    });
    if (entry) continue;
    store.modules = new Map(store.modules).set(module, {
      records: new Map(),
      nextId: bundleOf(module)?.initialNextId ?? 1n,
    });
    store.customization = new Map(store.customization).set(module, {
      snapshot: emptySnapshot(port.baselineOf(module)),
      audit: [],
    });
  }

  for (let left = [...work]; left.length; ) {
    const later: typeof left = [];
    let failure: ItemWriteError | undefined;
    for (const one of left) {
      const [module, items] = one;
      const { revision: _r, baselineVersion: _b, ...draft } = port.definition(orgId, module);
      const next = draft as Draft;
      for (const item of items.remove) drop(next, item);
      for (const item of items.put) {
        const secrets = knownSecrets(write.current.get(itemId(item)), write.salt);
        put(next, { ...item, value: unmarked(item.value, secrets) });
      }
      try {
        const names = items.put.find(({ kind }) => kind === "module")?.value.names as {
          singularLabel?: string;
          pluralLabel?: string;
        } | null;
        if (names?.singularLabel && names.pluralLabel)
          write.assertModuleNames(module, {
            singular: names.singularLabel,
            plural: names.pluralLabel,
          });
        const audit = {
          actorId,
          operation: "configuration.apply",
          targetIds: [...items.put, ...items.remove].map((item) => partKey(item)),
          timestamp: now.toISOString(),
        };
        port.replaceDefinition(orgId, module, next, audit, before.get(module));
      } catch (error) {
        if (!isAppError(error)) throw error;
        const [first] = [
          ...items.put,
          ...items.remove,
          ...[...write.put, ...write.remove].filter(isSet),
        ];
        if (first) failure ??= new ItemWriteError(first, false, error);
        later.push(one);
      }
    }
    if (later.length === left.length)
      throw failure ?? new AppError("conflict", "The definitions of the modules do not fit.");
    left = later;
  }
}

function stamped(item: Item, old: Json | undefined, write: StateWrite): Json {
  const { actorId, now, salt, current } = write;
  const value = unmarked(
    structuredClone(item.value.entry ?? null),
    knownSecrets(current.get(itemId(item)), salt),
  );
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const before = (old ?? {}) as JsonObject;
  const stamp = now.toISOString();
  if ("updatedBy" in value) Object.assign(value, { updatedBy: actorId, updatedAt: stamp });
  if ("modifiedBy" in value) Object.assign(value, { modifiedBy: actorId, modifiedTime: stamp });
  if ("revision" in value) value.revision = Number(before.revision ?? 0) + 1;
  if (hasMark(value))
    for (const name of ["active", "enabled"]) if (name in value) value[name] = false;
  return value;
}

/** Records inside a changed blueprint go on as far as it knows their state. */
function settleBlueprint(store: FixtureStore, id: string, blueprint: StoredBlueprint | undefined) {
  const kept = [...store.blueprintRecords].filter(([, member]) => {
    if (member.blueprintId !== id) return true;
    const record = store.modules.get(member.module)?.records.get(member.recordId);
    const { published, field } = blueprint ?? {};
    return Boolean(
      record &&
        published &&
        field &&
        transitionsFrom(published, stateOf(record.fields[field])).length,
    );
  });
  if (kept.length !== store.blueprintRecords.size) store.blueprintRecords = new Map(kept);
}

function applyEntries(store: FixtureStore, write: StateWrite): void {
  for (const { kind, collection } of STATE_KINDS) {
    if (collection === "globalSets") continue;
    const put = write.put.filter((item) => item.kind === kind);
    const remove = write.remove.filter((item) => item.kind === kind);
    if (!put.length && !remove.length) continue;
    const next = new Map(store[collection] as ReadonlyMap<string, unknown>);
    for (const { key } of remove) {
      const old = next.get(key) as StoredBlueprint | undefined;
      // A ready-made one would come back by itself.
      if (kind === "blueprint" && old && key.startsWith("sample-"))
        next.set(key, { ...old, enabled: false, draft: null, removed: true });
      else next.delete(key);
    }
    for (const item of put) {
      const { key } = item;
      const old = next.get(key) as Json | undefined;
      const entry = stamped(item, old, write);
      if (kind === "blueprint") {
        const { published } = entry as unknown as StoredBlueprint;
        const before = (old as unknown as StoredBlueprint | undefined)?.published?.version ?? 0;
        if (published) Object.assign(published, { version: before + 1 });
      }
      next.set(key, entry);
    }
    Object.assign(store, { [collection]: next });
    if (kind === "blueprint")
      for (const { key } of [...put, ...remove])
        settleBlueprint(
          store,
          key,
          remove.some((item) => item.key === key) ? undefined : store.blueprints.get(key),
        );
  }
}

/** Changes the record state inside the running commit of the store. */
export function applyState(store: FixtureStore, write: StateWrite): void {
  applyModules(store, write, putSets(store, write));
  dropSets(store, write);
  forgetValues(store, write.remove);
  applyEntries(store, write);
}
