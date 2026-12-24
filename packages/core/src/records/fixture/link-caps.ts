import { ACCESS_LEVELS, type AccessLevel } from "../../access/types";
import type { FieldValue, RecordData } from "../contract";
import { attachmentParent } from "./attachments/hooks";
import type { FixtureModuleStore } from "./hooks";
import { changedKeys } from "./versioned-map";

type Fields = Readonly<Record<string, FieldValue>>;
type Caps = Readonly<Record<string, AccessLevel>>;
type Modules = ReadonlyMap<string, FixtureModuleStore>;

/**
 * A link can open a record through the one it points to. So a record keeps, for each link that
 * somebody without full access of their own has set, what they could do themselves: nobody gets
 * more through that link (ADR 0054).
 */
export const LINK_CAPS_KEY = "$linked";
const FULL: AccessLevel = "read_write_delete";

export const minLevel = (a: AccessLevel, b: AccessLevel): AccessLevel =>
  ACCESS_LEVELS.indexOf(a) <= ACCESS_LEVELS.indexOf(b) ? a : b;

const capsOf = (fields: Fields | undefined) =>
  fields?.[LINK_CAPS_KEY] as unknown as Caps | undefined;

/** The most a link gives. A record that was read does not carry it, so the stored one is asked. */
export function linkCap(modules: Modules, module: string, fields: Fields, link: string) {
  const store = modules.get(module);
  const id = String(fields.id ?? "");
  const caps = Object.hasOwn(fields, LINK_CAPS_KEY)
    ? capsOf(fields)
    : capsOf((store?.records.get(id) ?? store?.deletedRecords?.get(id))?.fields);
  return caps?.[link] ?? FULL;
}

const targetOf = (value: FieldValue | undefined) => {
  const parent = attachmentParent(value);
  return parent ? `${parent.module}/${parent.id}` : null;
};

/** Marks the links that a commit has set, whichever way the write came. */
export function settleLinkCaps(deps: {
  before: Modules;
  after: Modules;
  links(module: string): readonly string[];
  /** What the writer can do by their own rights with what the link opens. */
  most(module: string, link: string, before: Fields | undefined, after: Fields): AccessLevel;
  writable(module: string): Map<string, RecordData>;
}): void {
  for (const [module, { records }] of [...deps.after]) {
    const old = deps.before.get(module)?.records;
    if (old === records) continue;
    const links = deps.links(module);
    if (!links.length) continue;
    for (const id of [...(changedKeys(old, records) ?? records.keys())]) {
      const record = records.get(id);
      // A record out of the recycle bin comes back with the links it had.
      const before = old?.get(id) ?? deps.before.get(module)?.deletedRecords?.get(id);
      if (!record || record === before) continue;
      let caps: Record<string, AccessLevel> | undefined;
      for (const link of links) {
        const target = targetOf(record.fields[link]);
        if (target === targetOf(before?.fields[link])) continue;
        const most = target ? deps.most(module, link, before?.fields, record.fields) : FULL;
        const known: Caps = caps ?? capsOf(record.fields) ?? {};
        if ((known[link] ?? FULL) === most) continue;
        const { [link]: _old, ...rest } = known;
        caps = most === FULL ? rest : { ...rest, [link]: most };
      }
      if (!caps) continue;
      const { [LINK_CAPS_KEY]: _caps, ...fields } = record.fields;
      const mark: Fields = Object.keys(caps).length
        ? { [LINK_CAPS_KEY]: caps as unknown as FieldValue }
        : {};
      deps.writable(module).set(id, { ...record, fields: { ...fields, ...mark } });
    }
  }
}
