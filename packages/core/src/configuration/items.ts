import { createHash } from "node:crypto";
import { COUNTRY_SET, type GlobalSet, STATE_SET } from "../customization/global-sets";
import type { StoredCustomization } from "../customization/memory";
import type { CustomizationSnapshot } from "../customization/types";
import { isMadeModule, type MadeModule } from "../records/made-modules";
import type { TeamspaceItem } from "../teamspaces/model";
import { type ItemPage, kindInfo, STATE_KINDS, TABLE_KINDS } from "./kinds";
import { type Json, type JsonObject, marked, secretsBehind } from "./marks";

/** One thing somebody can choose to deploy (ADR 0043). `value` holds real secrets: never show it. */
export interface Item {
  kind: string;
  key: string;
  /** The module it belongs to, where it belongs to one. */
  module: string | null;
  name: string;
  value: JsonObject;
  /** Why the item cannot leave its organization; it is shown and refused. */
  refused?: "files";
  /** Somebody's own, or of a team module: neither copied nor shown to anybody. */
  personal?: true;
  /** What a field on a global set offers, and for a set the words its values stand with. */
  offers?: readonly (readonly string[])[];
}
export type Items = ReadonlyMap<string, Item>;
export const itemId = ({ kind, key }: Pick<Item, "kind" | "key">) => `${kind}/${key}`;

/** Everything of an organization that items are made of, as one statement read it. */
export interface RawConfiguration {
  tables: ReadonlyMap<string, readonly JsonObject[]>;
  entries: readonly { kind: string; key: string; data: Json }[];
}

const text = (value: Json | undefined): string => (typeof value === "string" ? value : "");
const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Columns and properties that only say who touched an item and when, or how it is doing. */
const VOLATILE: ReadonlySet<string> = new Set([
  "created_at",
  "updated_at",
  "modified_at",
  "created_by",
  "updated_by",
  "modified_by",
  "saved_at",
  "saved_by",
  "published_at",
  "published_by",
  "restored_from",
  "revision",
  "version",
  "position_changed_at",
  "last_used_at",
  "last_status",
  "last_failure",
  "idempotency_key",
  "createdAt",
  "createdBy",
  "createdTime",
  "updatedAt",
  "updatedBy",
  "modifiedTime",
  "modifiedBy",
  "publishedAt",
  "checkedAt",
  "lastUserId",
  "excluded",
]);
/** Set by the server, so it is no change of the item when only these differ. */
function lasting(value: Json, depth = 0): Json {
  if (Array.isArray(value)) return value.map((item) => lasting(item, depth + 1));
  if (!isObject(value)) return value;
  // Deeper down the same words can be part of the definition itself.
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      depth <= 3 && VOLATILE.has(key) ? [] : [[key, lasting(item, depth + 1)] as const],
    ),
  );
}

export function canonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!isObject(value)) return JSON.stringify(value) ?? "null";
  return `{${Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key] as Json)}`)
    .join(",")}}`;
}

/** Variables may hold access keys; only those opened to templates are safe to carry. */
export const withholdsValue = (kind: string, row: JsonObject) =>
  kind === "variable" && row.in_templates !== true;

/** What is compared, packed and copied: the item without its secrets. */
export function carried(item: Item, salt: string): JsonObject {
  const value = marked(item.value, salt);
  if (item.kind === "path_finder" && isObject(value.row))
    return {
      ...value,
      row: {
        ...value.row,
        status: "draft",
        active_version: null,
        tracking_since: null,
        updated_by: null,
      },
    };
  if (!isObject(value.row) || !withholdsValue(item.kind, value.row)) return value;
  return { ...value, row: { ...value.row, value: null } };
}
/**
 * A mark is given its secret back only where the item itself held it before. Otherwise somebody
 * could move the mark into an item of their own and read the secret there.
 */
export const knownSecrets = (own: Item | undefined, salt: string) =>
  own ? secretsBehind([own.value], salt) : new Map<string, string>();

const comparable = (item: Item, salt: string) => lasting(carried(item, salt)) as JsonObject;

export const fingerprint = (item: Item, salt: string): string =>
  createHash("sha256")
    .update(`${salt}\n${canonical(comparable(item, salt))}`)
    .digest("hex");

/** Names of the properties that differ, for the change set; never what they hold. */
export function changedParts(before: Item | undefined, after: Item | undefined, salt: string) {
  if (!before || !after) return [];
  const flat = (item: Item) => {
    const { row, children, ...rest } = comparable(item, salt);
    return { ...rest, ...(isObject(row) ? row : {}), ...(isObject(children) ? children : {}) };
  };
  const [old, next] = [flat(before) as JsonObject, flat(after) as JsonObject];
  return [...new Set([...Object.keys(old), ...Object.keys(next)])].filter(
    (key) => canonical(old[key] ?? null) !== canonical(next[key] ?? null),
  );
}

const without = (row: JsonObject, column: string): JsonObject => {
  const { [column]: _left, ...rest } = row;
  return rest;
};

function tableItems({ tables }: RawConfiguration): Item[] {
  const items: Item[] = [];
  const files = new Set(
    ["email_template_files", "inventory_template_files"].flatMap((table) =>
      (tables.get(table) ?? []).map((row) => row.template_id),
    ),
  );
  for (const kind of TABLE_KINDS) {
    const children = (kind.children ?? []).map((child) => {
      const rows = new Map<string, JsonObject[]>();
      for (const row of tables.get(child.table) ?? []) {
        const parent = String(row[child.parent]);
        rows.set(parent, [...(rows.get(parent) ?? []), row]);
      }
      return { child, rows };
    });
    for (const stored of tables.get(kind.table) ?? []) {
      const configuration =
        kind.kind === "api_usage_notices" ? without(stored, "notified") : stored;
      const row = without(configuration, "organization_id");
      const key = kind.primaryKey.map((column) => String(row[column])).join(":");
      items.push({
        kind: kind.kind,
        key,
        module: typeof row.module === "string" ? row.module : null,
        name:
          text(row.name) ||
          text(row.module) ||
          (kind.kind === "calendar_booking_form" ? text((row.config as JsonObject)?.name) : "") ||
          key,
        value: {
          row,
          ...(children.length
            ? {
                children: Object.fromEntries(
                  children.map(({ child, rows }) => [
                    child.table,
                    (rows.get(key) ?? [])
                      .filter((one) => !child.version || one.version === row.version)
                      .map((one) => without(one, "organization_id"))
                      .sort((a, b) =>
                        canonical(child.primaryKey.map((column) => a[column] ?? null)) <
                        canonical(child.primaryKey.map((column) => b[column] ?? null))
                          ? -1
                          : 1,
                      ),
                  ]),
                ),
              }
            : {}),
        },
        ...(row.visibility === "private" || row.access === "private" ? { personal: true } : {}),
        ...(files.has(key) ? { refused: "files" as const } : {}),
      });
    }
  }
  return items;
}

function moduleItems(
  module: string,
  snapshot: Partial<CustomizationSnapshot>,
  made: MadeModule | undefined,
): Item[] {
  // Naming every property here makes a newly added one a compile error instead of a lost change.
  const {
    moduleProperties,
    fields,
    fieldPatches,
    layouts,
    conversionMapping,
    businessCard,
    pipelines,
    validationRules,
    layoutRules,
    fieldDependencies,
    // The lists are items of their own; the rest counts the changes.
    views: _views,
    // Related list columns and orders belong to the organization that saved them.
    relatedListColumns: _relatedListColumns,
    relatedListSorts: _relatedListSorts,
    revision: _revision,
    baselineVersion: _baselineVersion,
    ...unknown
  } = snapshot;
  unknown satisfies Record<string, never>;
  const items: Item[] = [];
  const shown = moduleProperties?.pluralLabel ?? module;
  const add = (kind: string, key: string, name: string, value: object) =>
    items.push({ kind, key, module, name, value: value as JsonObject });
  if (moduleProperties || made)
    add("module", module, shown, {
      names: moduleProperties ?? null,
      ...(made ? { hidden: made.hidden } : {}),
    });
  const patches = fieldPatches ?? {};
  const added = new Map((fields ?? []).map((field) => [field.id, field]));
  for (const id of new Set([...added.keys(), ...Object.keys(patches)])) {
    const field = added.get(id);
    const patch = patches[id];
    const name = patch?.label ?? field?.label ?? id.slice(id.lastIndexOf(":") + 1);
    add("field", `${module}:${id}`, name, { field: field ?? null, patch: patch ?? null });
  }
  if (layouts) add("layout", module, shown, { layouts });
  if (conversionMapping) add("conversion_mapping", module, shown, { mapping: conversionMapping });
  if (businessCard) add("business_card", module, shown, { card: businessCard });
  if (pipelines?.length)
    add("pipelines", module, pipelines.map(({ name }) => name).join(", "), { pipelines });
  const label = (id: string) =>
    patches[id]?.label ?? added.get(id)?.label ?? id.slice(id.lastIndexOf(":") + 1);
  for (const rule of validationRules ?? [])
    add("validation_rule", `${module}:${rule.id}`, label(rule.field), { rule });
  for (const rule of layoutRules ?? [])
    add("layout_rule", `${module}:${rule.id}`, rule.name, { rule });
  for (const rule of fieldDependencies ?? [])
    add(
      "field_dependency",
      `${module}:${rule.id}`,
      `${label(rule.parent)} – ${label(rule.child)}`,
      { rule },
    );
  return items;
}

function stateItems({ entries }: RawConfiguration): Item[] {
  const items: Item[] = [];
  const made = new Map<string, MadeModule>();
  for (const { kind, key, data } of entries)
    if (kind === "made_module") made.set(key, data as unknown as MadeModule);
  const customized = new Set<string>();
  for (const { kind, key, data } of entries) {
    if (kind === "customization") {
      const entry = made.get(key);
      if (isMadeModule(key) && (!entry || entry.deletedTime)) continue;
      customized.add(key);
      items.push(
        ...moduleItems(key, (data as unknown as StoredCustomization).snapshot, made.get(key)),
      );
      continue;
    }
    if (!STATE_KINDS.some((one) => one.kind === kind)) continue;
    const value = isObject(data) ? data : null;
    const own = kind === "view" && isObject(value?.sharing) && value.sharing.access === "only_me";
    if (kind === "blueprint" && value?.removed === true) continue;
    items.push({
      kind,
      key,
      module: kind === "locking" ? key : typeof value?.module === "string" ? value.module : null,
      name: text(value?.name) || text(value?.module) || key,
      value: { entry: data },
      ...(own ? { personal: true } : {}),
    });
  }
  return items;
}

/** The built-in address fields are no items, so their names stand here. */
const ADDRESS_FIELDS = ["", "Billing_", "Shipping_", "Mailing_", "Other_"];
const BUILT_IN_USERS: ReadonlyMap<string, readonly (readonly string[])[]> = new Map([
  [COUNTRY_SET, ADDRESS_FIELDS.map((part) => [`${part}Country`])],
  [STATE_SET, ADDRESS_FIELDS.map((part) => [`${part}State`])],
]);

/** Fields on a global set hold no values, so what names a value has to find it through the set. */
function withOffers(items: readonly Item[]): Item[] {
  const values = new Map(
    items.flatMap(({ kind, key, value }) =>
      kind === "global_set"
        ? [[key, (value.entry as unknown as GlobalSet).values.map((one) => one.storedValue)]]
        : [],
    ),
  );
  if (!values.size) return [...items];
  const users = new Map([...BUILT_IN_USERS].map(([id, words]) => [id, [...words]]));
  const offered = (words: readonly (readonly string[])[], id: string) =>
    words.flatMap((one) => (values.get(id) ?? []).map((value) => [...one, value]));
  const fields = items.map((item) => {
    if (item.kind !== "field") return item;
    const { field, patch } = item.value as {
      field: { globalSet?: string; apiName: string; lifecycle?: string } | null;
      patch: { globalSet?: string | null; picklist?: unknown } | null;
    };
    const own = patch?.picklist ? null : field?.globalSet;
    const id = patch?.globalSet === undefined ? own : patch.globalSet;
    if (!id || field?.lifecycle === "retired") return item;
    const apiName = field?.apiName ?? partOf(item).replace(/^field:/, "");
    const words = [item.module ?? "", apiName];
    users.set(id, [...(users.get(id) ?? []), words]);
    return { ...item, offers: offered([words], id) };
  });
  return fields.map((item) =>
    item.kind === "global_set"
      ? { ...item, offers: offered(users.get(item.key) ?? [], item.key) }
      : item,
  );
}
const partOf = ({ key }: Item) => key.slice(key.indexOf(":") + 1);

/** Team modules as the record store has them; also deleted ones, whose rules can still be there. */
export const teamModulesOf = (
  entries: readonly { kind: string; key: string; data: unknown }[],
): string[] =>
  entries.flatMap(({ kind, key, data }) =>
    kind === "made_module" && (data as MadeModule).team ? [key] : [],
  );

/**
 * A team module stays where its people are (ADR 0046): a copy would open it to whoever has the
 * rights of the organization there. All that names it stays as well, but for the ready-made
 * teamspace, which every organization has: that one only loses the entry.
 */
const ALWAYS_CARRIED: ReadonlySet<string> = new Set(["profile", "role", "group", "global_set"]);
function withoutTeams(items: readonly Item[], teams: readonly string[]): Item[] {
  if (!teams.length) return [...items];
  const closed = new Set(teams);
  const open = (ids: Json | undefined) =>
    Array.isArray(ids) ? ids.filter((id) => !closed.has(String(id))) : [];
  return items.map((item) => {
    if (ALWAYS_CARRIED.has(item.kind) || !teams.some((team) => mentions(item, [team]))) return item;
    const { row } = item.value;
    if (item.kind !== "teamspace" || !isObject(row) || row.is_default !== true)
      return { ...item, personal: true };
    const places = ((row.items ?? []) as unknown as TeamspaceItem[]).flatMap(
      (place): TeamspaceItem[] =>
        place.kind === "folder"
          ? [{ ...place, links: open(place.links) as string[] }]
          : closed.has(place.id)
            ? []
            : [place],
    );
    const own = { ...row, items: places as unknown as Json, known: open(row.known) };
    return { ...item, value: { ...item.value, row: own } };
  });
}

export function itemsOf(raw: RawConfiguration): Items {
  const items = withOffers([...stateItems(raw), ...tableItems(raw)]);
  return new Map(
    withoutTeams(items, teamModulesOf(raw.entries)).map((item) => [itemId(item), item] as const),
  );
}

export const pageOf = (item: Pick<Item, "kind">): ItemPage => kindInfo(item.kind).page;

/**
 * How other items name this one. Each entry is a set of words that stand together where it is
 * named: an API name alone could be that of another module's field.
 */
export function namesOf(item: Item): readonly (readonly string[])[] {
  const { kind, key, module, value } = item;
  if (kind === "module") return isMadeModule(key) ? [[key]] : [];
  if (kind === "global_set") return [["globalSet", key], ...(item.offers ?? [])];
  // As a message writes it; see `unsubscribeToken`.
  if (kind === "unsubscribe_link") return [[`L${key.replaceAll("-", "").toLowerCase()}`]];
  if (kind === "layout") {
    const { layouts } = value as { layouts?: { sections: { id: string }[] }[] };
    return (layouts ?? []).flatMap(({ sections }) => sections.map(({ id }) => [id]));
  }
  if (kind === "field") {
    const { field, patch } = value as {
      field: { lifecycle?: string; apiName?: string; picklist?: { storedValue: string }[] } | null;
      patch: { picklist?: { storedValue: string }[] } | null;
    };
    if (field?.lifecycle === "retired") return [];
    const id = partOf(item);
    const apiName = field?.apiName ?? id.replace(/^field:/, "");
    const options = (patch?.picklist ?? field?.picklist ?? []).map(
      ({ storedValue }) => storedValue,
    );
    return [
      ...(field ? [[id], [module ?? "", apiName]] : []),
      ...options.filter(Boolean).map((option) => [module ?? "", apiName, option]),
      ...(item.offers ?? []),
    ];
  }
  if (
    !TABLE_KINDS.some((one) => one.kind === kind && one.primaryKey[0] === "id") &&
    kind !== "view"
  )
    return [];
  const apiName = isObject(value.row) ? text(value.row.api_name) : "";
  return apiName ? [[key], [apiName]] : [[key]];
}

const texts = new WeakMap<Item, string>();
function textOf(item: Item): string {
  let held = texts.get(item);
  if (held === undefined) {
    held = `${item.module ?? ""} ${JSON.stringify(item.value)}`;
    texts.set(item, held);
  }
  return held;
}
const WORD = /[\p{L}\p{N}_]/u;
/** Not a part of a longer name. A letter writes a linked record as `Contacts__Account_Name`. */
const alone = (held: string, from: number, to: number): boolean =>
  (!WORD.test(held[from - 1] ?? " ") ||
    /[\p{L}\p{N}]__$/u.test(held.slice(Math.max(0, from - 3), from))) &&
  (!WORD.test(held[to] ?? " ") || /^__\p{Lu}/u.test(held.slice(to, to + 3)));
/** Whether the words stand somewhere in the item, each on its own. */
export function mentions(item: Item, words: readonly string[]): boolean {
  const held = textOf(item);
  return words.every((word) => {
    const sought = JSON.stringify(word).slice(1, -1);
    for (let at = held.indexOf(sought); at >= 0; at = held.indexOf(sought, at + 1))
      if (alone(held, at, at + sought.length)) return true;
    return false;
  });
}
