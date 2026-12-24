import { carried, type Item, type Items, mentions, namesOf } from "../configuration/items";
import { STATE_KINDS, TABLE_KINDS } from "../configuration/kinds";
import type { Json, JsonObject } from "../configuration/marks";
import { isMadeModule, madeModuleName, madeModuleNumber } from "../records/made-modules";
import type { LeftOut } from "./model";

/** Stands for every person of the source; the owner of the receiver takes the place. */
export const SOMEBODY = "00000000-0000-4000-8000-000000000001";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const RECORD_ID = /(?<![0-9])\d{18}(?![0-9])/g;
const MADE = /\bCustomModule[1-9]\d{0,3}(?=\b|__[A-Z])/g;

export interface Package {
  items: Item[];
  leftOut: LeftOut[];
}

const found = (items: Iterable<Item>, pattern: RegExp): string[] => [
  ...new Set(
    [...items].flatMap(({ key, value }) => `${key} ${JSON.stringify(value)}`.match(pattern) ?? []),
  ),
];
/** Ids inside the items that could be those of people or records. */
export const uuidsIn = (items: Iterable<Item>) => found(items, UUID).map((id) => id.toLowerCase());
export const recordIdsIn = (items: Iterable<Item>) => found(items, RECORD_ID);

const canonicalText = (value: Json) => JSON.stringify(value);
/** Shares of a template have one row per person, with an id and a right of its own. */
function withoutOwnId(value: Json): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  if (!("template_id" in value)) return value;
  const { id: _id, can_edit: _right, ...row } = value;
  return row;
}
/** Two people of a list became the same one. */
function merged(value: Json): Json {
  if (Array.isArray(value)) {
    const seen = new Set<string>();
    return value.map(merged).filter((item) => {
      const text = canonicalText(withoutOwnId(item));
      if (!text.includes(SOMEBODY)) return true;
      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    });
  }
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, merged(item)]));
}

function rewritten(item: Item, change: (text: string) => string): Item {
  const { kind, key, module, name, value } = JSON.parse(
    change(
      JSON.stringify({ kind: item.kind, key: item.key, module: item.module, value: item.value }),
    ),
  ) as Item;
  return { kind, key, module, name: item.name ?? name, value };
}

/**
 * The configuration of the source as it may leave it: without secrets, people and records. An
 * item that cannot do without one of its records or files stays behind with all that names it.
 */
export function pack(
  items: Items,
  salt: string,
  people: ReadonlySet<string>,
  records: ReadonlySet<string>,
): Package {
  const sandboxOnly = new Set(
    [...TABLE_KINDS, ...STATE_KINDS].filter((one) => one.sandboxOnly).map(({ kind }) => kind),
  );
  const offered = [...items.values()].filter(
    (item) => !item.personal && !sandboxOnly.has(item.kind),
  );
  const stays = new Set(
    offered.filter(
      (item) => item.refused !== undefined || recordIdsIn([item]).some((id) => records.has(id)),
    ),
  );
  for (const gone of stays)
    for (const words of namesOf(gone))
      for (const other of offered)
        if (!stays.has(other) && mentions(other, words)) stays.add(other);
  return {
    items: offered
      .filter((item) => !stays.has(item))
      .map((item) => {
        const safe = rewritten({ ...item, value: carried(item, salt) }, (text) =>
          text.replace(UUID, (id) => (people.has(id.toLowerCase()) ? SOMEBODY : id)),
        );
        return { ...safe, value: merged(safe.value) as JsonObject };
      }),
    leftOut: [...stays].map(({ kind, module, name }) => ({ kind, module, name })),
  };
}

export interface Receiver {
  items: Items;
  ownerId: string;
  /** Profiles and roles members have now. */
  profiles: ReadonlySet<string>;
  roles: ReadonlySet<string>;
  /** Numbers of made modules that were ever given out. */
  moduleNumbers: readonly number[];
}
export interface Plan {
  put: Item[];
  remove: Item[];
}

const rowOf = (item: Item) => (item.value.row ?? {}) as JsonObject;
/** Items every organization has one of, or whose name may stand only once. */
function identity(item: Item): string | null {
  const row = rowOf(item);
  const name = String(row.name ?? "").toLowerCase();
  if (item.kind === "profile") return row.kind === "custom" ? `name ${name}` : `kind ${row.kind}`;
  if (item.kind === "role") return row.parent_role_id === null ? "root" : `name ${name}`;
  if (item.kind === "group") return `name ${name}`;
  if (item.kind === "variable_group")
    return row.is_default === true ? "default" : `name ${String(row.api_name).toLowerCase()}`;
  if (item.kind === "teamspace") return row.is_default === true ? "default" : null;
  if (item.kind === "home_page") return row.kind === "manager" ? "manager" : null;
  return null;
}

/** Folders of several people now belong to one, who cannot have two of the same name. */
function withOwnNames(items: readonly Item[]): Item[] {
  const all = new Map(
    ["template_folder", "inventory_template_folder"].map((kind) => [kind, new Set<string>()]),
  );
  return items.map((item) => {
    const taken = all.get(item.kind);
    if (!taken) return item;
    const row = rowOf(item);
    const wanted = String(row.name);
    let name = wanted;
    for (let next = 2; taken.has(name.toLowerCase()); next++) {
      const ending = ` (${next})`;
      name = wanted.slice(0, 100 - ending.length) + ending;
    }
    taken.add(name.toLowerCase());
    return { ...item, name, value: { ...item.value, row: { ...row, name } } };
  });
}

/** What the receiver has to write and to delete so that its configuration is that of the package. */
export function unpack(items: readonly Item[], receiver: Receiver): Plan {
  const { items: current, ownerId, moduleNumbers } = receiver;
  const own = new Map(
    [...current.values()].flatMap((item) => {
      const known = identity(item);
      return known ? [[`${item.kind} ${known}`, item.key] as const] : [];
    }),
  );
  const ids = new Map([[SOMEBODY, ownerId]]);
  for (const item of items) {
    const key = own.get(`${item.kind} ${identity(item)}`);
    if (key) ids.set(item.key.toLowerCase(), key);
  }
  // A number is never given out twice, not even after its module was deleted.
  let number = Math.max(0, ...moduleNumbers);
  const modules = new Map(
    items
      .flatMap(({ kind, key }) => (kind === "module" && isMadeModule(key) ? [key] : []))
      .sort((a, b) => madeModuleNumber(a) - madeModuleNumber(b))
      .map((name) => [name as string, madeModuleName(++number)] as const),
  );
  const put = withOwnNames(
    items.map((item) =>
      rewritten(item, (text) =>
        text
          .replace(UUID, (id) => ids.get(id.toLowerCase()) ?? id)
          .replace(MADE, (name) => modules.get(name) ?? name),
      ),
    ),
  );
  const arriving = new Set(put.map(({ kind, key }) => `${kind}/${key}`));

  // Members keep the profile and the role they have, and roles their place below the others.
  const kept = new Set<string>();
  for (const [id, item] of current)
    if (
      item.kind === "module_default" ||
      (item.kind === "profile" && receiver.profiles.has(item.key))
    )
      kept.add(id);
  for (let key of receiver.roles)
    for (;;) {
      const role = current.get(`role/${key}`);
      if (!role || kept.has(`role/${key}`)) break;
      kept.add(`role/${key}`);
      const parent = rowOf(role).parent_role_id;
      if (typeof parent !== "string") break;
      key = parent;
    }
  const remove = [...current].flatMap(([id, item]) =>
    arriving.has(id) || kept.has(id) || item.personal ? [] : [item],
  );
  // Somebody's own list or report that needs something that goes cannot stay.
  const gone = new Set(remove);
  for (const item of gone)
    for (const words of namesOf(item))
      for (const other of current.values())
        if (other.personal && !gone.has(other) && mentions(other, words)) gone.add(other);
  return { put, remove: [...gone] };
}
