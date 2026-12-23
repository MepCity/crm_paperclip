import { type StoredBlueprint, stateOf, transitionsFrom } from "../blueprints/model";
import { emptySnapshot } from "../customization/resolver";
import type { CustomizationField, CustomizationSnapshot } from "../customization/types";
import { AppError, isAppError } from "../errors";
import type { RecordData } from "../records/contract";
import { bundleOf, madeModulesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { FixtureStore } from "../records/fixture/store";
import type { ModuleNamePair } from "../records/made-modules";
import { madeModuleNumber } from "../records/made-modules";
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

/** Writes the definitions of the modules. Modules name each other, so their order is found by trying. */
function applyModules(store: FixtureStore, write: StateWrite): void {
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
        port.replaceDefinition(orgId, module, next, {
          actorId,
          operation: "configuration.apply",
          targetIds: [...items.put, ...items.remove].map((item) => partKey(item)),
          timestamp: now.toISOString(),
        });
      } catch (error) {
        if (!isAppError(error)) throw error;
        const [first] = [...items.put, ...items.remove];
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
  applyModules(store, write);
  forgetValues(store, write.remove);
  applyEntries(store, write);
}
