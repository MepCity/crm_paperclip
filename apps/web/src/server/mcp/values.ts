import type { FieldDefinition, FieldValue, ModuleMetadata, RecordData } from "@crm/core/records";
import type { ToolContext } from "./tool";

/** Characters of one text inside a list, and inside a single record. */
export const TEXT_LIMIT = { list: 500, record: 10_000 } as const;

type Plain = string | number | boolean | null | readonly Plain[] | { [key: string]: Plain };

const shorten = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit)}… [${text.length} characters in all]` : text;

function plain(
  field: FieldDefinition | undefined,
  value: unknown,
  names: ReadonlyMap<string, string>,
  limit: number,
): Plain {
  if (typeof value === "string") {
    if (field?.dataType !== "ownerlookup") return shorten(value, limit);
    return { id: value, name: names.get(value) ?? "" };
  }
  if (Array.isArray(value)) return value.map((item) => plain(field, item, names, limit));
  if (typeof value !== "object" || value === null) return (value ?? null) as Plain;
  return Object.fromEntries(
    Object.entries(value)
      // The field already says to which module it leads, unless it can lead to several.
      .filter(([key]) => key !== "module" || field?.lookup?.modules || !field?.lookup)
      .map(([key, part]) => [key, plain(undefined, part, names, limit)]),
  );
}

/** A value of a query, whose columns can be calculations without a field. */
export const plainValue = (
  field: FieldDefinition | null,
  value: FieldValue,
  names: ReadonlyMap<string, string>,
): Plain => plain(field ?? undefined, value, names, TEXT_LIMIT.list);

/** A record without its empty fields: `{ id, Last_Name: "…", Owner: { id, name } }`. */
export async function compactRecord(
  { names }: ToolContext,
  { fields }: Pick<ModuleMetadata, "fields">,
  record: RecordData,
  limit: number = TEXT_LIMIT.list,
): Promise<Record<string, Plain>> {
  const people = await names();
  const known = new Map(fields.map((field) => [field.apiName, field]));
  const entries = Object.entries(record.fields).flatMap(([name, value]): [string, Plain][] => {
    const empty = value === null || value === "" || (Array.isArray(value) && !value.length);
    return name === "id" || empty ? [] : [[name, plain(known.get(name), value, people, limit)]];
  });
  return { id: record.id, ...Object.fromEntries(entries) };
}
