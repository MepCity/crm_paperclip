import type { FieldValue, RecordData } from "../contract";
import type { FixtureHookContext, FixtureModuleStore } from "./hooks";

type Row = Record<string, unknown>;
const isObject = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const idOf = (value: unknown) =>
  isObject(value) && typeof value.id === "string" ? value.id : null;

/** The kind under which a person of the module is invited to a meeting. */
const INVITED_AS: Readonly<Record<string, string>> = { Leads: "lead", Contacts: "contact" };

/**
 * A guest list that names the record that stays instead of the merged ones, once. The guest keeps
 * the name and the address the invitation went to. The same value when nobody of them is invited.
 */
export function mergedGuests(
  value: unknown,
  module: string,
  removed: ReadonlySet<string>,
  masterId: string,
): unknown {
  const type = INVITED_AS[module];
  const isGone = (row: unknown) =>
    isObject(row) && row.type === type && removed.has(String(row.id ?? ""));
  if (!type || !Array.isArray(value) || !value.some(isGone)) return value;
  let invited = value.some((row) => isObject(row) && row.type === type && row.id === masterId);
  return value.flatMap((row) => {
    if (!isGone(row)) return [row];
    if (invited) return [];
    invited = true;
    return [{ ...(row as Row), id: masterId }];
  });
}

/** The value with every reference to a merged record leading to the one that stays. */
export function withMergedReferences(
  value: unknown,
  module: string,
  merged: ReadonlySet<string>,
  id: string,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => withMergedReferences(item, module, merged, id));
  if (!isObject(value)) return value;
  const names =
    typeof value.module === "string"
      ? value.module
      : Object.keys(INVITED_AS).find((name) => INVITED_AS[name] === value.type);
  const next = Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      withMergedReferences(item, module, merged, id),
    ]),
  );
  return names === module && typeof value.id === "string" && merged.has(value.id)
    ? { ...next, id }
    : next;
}

/** The lines of a document, or what else a field holds as a list, when one names a merged record. */
export function mergedRows(
  value: FieldValue | undefined,
  module: string,
  removed: ReadonlySet<string>,
  masterId: string,
): FieldValue {
  const names = (row: unknown) =>
    isObject(row) &&
    Object.values(row).some(
      (ref) => isObject(ref) && ref.module === module && removed.has(String(ref.id ?? "")),
    );
  return Array.isArray(value) && value.some(names)
    ? (withMergedReferences(value, module, removed, masterId) as FieldValue)
    : (value ?? null);
}

/** The master carries the tags of all records; the merged ones keep theirs in the recycle bin. */
export function mergeTags(store: FixtureModuleStore, ids: readonly string[], masterId: string) {
  const own = store.tagLinks?.get(masterId);
  const tags = new Set([masterId, ...ids].flatMap((id) => [...(store.tagLinks?.get(id) ?? [])]));
  if (tags.size !== (own?.size ?? 0)) store.tagLinks = new Map(store.tagLinks).set(masterId, tags);
}

/** The places of the duplicates in campaigns go to the master, which is in each of them once. */
export function transferCampaignPlacesToMaster(
  module: "Leads" | "Contacts" | "Campaigns",
  ids: readonly string[],
  masterId: string,
  ctx: FixtureHookContext,
): void {
  if (!ctx.registeredModules.includes("Campaign_Members")) return;
  const side = { Leads: "Lead", Contacts: "Contact", Campaigns: "Campaign" }[module];
  const { records } = ctx.moduleStore("Campaign_Members");
  /** The other end of the place: the campaign, or whoever is in it. */
  const other = ({ fields }: RecordData) =>
    ["Campaign", "Lead", "Contact"]
      .filter((name) => name !== side)
      .map((name) => idOf(fields[name]) ?? "")
      .join("/");
  const rows = [...records.values()];
  const taken = new Set(rows.filter(({ fields }) => idOf(fields[side]) === masterId).map(other));
  for (const row of rows) {
    if (!ids.includes(idOf(row.fields[side]) ?? "")) continue;
    if (taken.has(other(row))) records.delete(row.id);
    else {
      taken.add(other(row));
      const place: FieldValue = { module, id: masterId };
      records.set(row.id, { id: row.id, fields: { ...row.fields, [side]: place } });
    }
  }
}
