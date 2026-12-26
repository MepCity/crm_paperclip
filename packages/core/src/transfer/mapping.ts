/**
 * Pure helpers shared by the server preview and the browser "Auto Mapping" button.
 * No imports from the rest of the package: the web bundle loads this file directly.
 */
import type { NumberFormatId } from "../format/personal";
import type { FieldDefinition } from "../records/contract";

export interface MappableField {
  apiName: string;
  label: string;
  type: string;
  /** Other accepted names, such as the labels of the other interface language. */
  aliases?: readonly string[];
  /** Everyday words for the field, the likeliest first. Only used where no name matches. */
  synonyms?: readonly string[];
}

export interface SuggestedMapping {
  column: number;
  field: string | null;
}

/** In which order a column writes day, month and year; the signs between them do not matter. */
export const DATE_ORDERS = ["dmy", "mdy", "ymd"] as const;
export type DateOrder = (typeof DATE_ORDERS)[number];
/** How a column writes its dates or numbers; without one they are read as the person writes them. */
export type ColumnFormat = DateOrder | NumberFormatId;

/** What the values of a column look like, to choose its format and the type of a new field. */
export interface ColumnHint {
  type: ImportedFieldType;
  date?: DateOrder;
  number?: NumberFormatId;
}
/** Types a field created from a column can have. */
export const IMPORTED_FIELD_TYPES = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "integer",
  "double",
  "currency",
  "date",
  "datetime",
  "boolean",
] as const;
export type ImportedFieldType = (typeof IMPORTED_FIELD_TYPES)[number];

export const formatKind = (type: string | undefined): "date" | "number" | undefined =>
  type === "date" || type === "datetime"
    ? "date"
    : type === "integer" || type === "double" || type === "currency"
      ? "number"
      : undefined;

/** The format a column needs for a field of this type; undefined when none is needed. */
export function suggestedFormat(
  type: string | undefined,
  hint: ColumnHint | undefined,
): ColumnFormat | undefined {
  const kind = formatKind(type);
  return kind && hint?.[kind];
}

const REFERENCE_TYPES = new Set([
  "lookup",
  "ownerlookup",
  "multi_module_lookup",
  "multiselectlookup",
]);

/** Lower-case, diacritic-insensitive key; only letters and digits survive. */
export function normalizeKey(value: string): string {
  return value
    .replace(/İ/g, "I")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export const isReferenceType = (type: string) => REFERENCE_TYPES.has(type);
export const isDottedIdHeader = (header: string) => /\.id\s*$/i.test(header);

const NAME_PARTS = new Set(["Salutation", "First_Name", "Last_Name"]);

/**
 * Fields an export offers: the visible ones, plus the parts of a person's name. Lists and
 * detail pages show the parts joined as Full Name, so metadata marks them form-only; an import
 * cannot take a joined name apart and needs the last name, so the export writes them as well.
 */
export function exportableFields(fields: readonly FieldDefinition[]): FieldDefinition[] {
  const joined = fields.some((field) => field.apiName === "Full_Name" && field.views.view);
  return fields.filter(
    (field) =>
      field.apiName !== "id" &&
      field.dataType !== "subform" &&
      (field.views.view || (joined && NAME_PARTS.has(field.apiName) && field.views.edit)),
  );
}

/**
 * Maps each column to at most one field. Matches the API name, the label and any alias.
 * An ambiguous or unknown header stays unmapped. A reference field that has both a name
 * column and an "<Field> Id" or "<Field>.id" column is mapped to the name column.
 * Synonyms fill only fields that no column names, from columns that name no field.
 */
export function suggestMapping(
  headers: readonly string[],
  fields: readonly MappableField[],
  recordIdLabels: readonly string[] = ["Record Id"],
): SuggestedMapping[] {
  const idKeys = new Set(["id", "recordid", ...recordIdLabels.map(normalizeKey)]);
  const primary = new Map<string, Set<string>>();
  const secondary = new Map<string, Set<string>>();
  const idColumn = new Map<string, Set<string>>();
  const add = (index: Map<string, Set<string>>, key: string, field: string) => {
    if (!key) return;
    const set = index.get(key) ?? new Set<string>();
    set.add(field);
    index.set(key, set);
  };
  for (const field of fields) {
    const own = [field.apiName, field.label];
    for (const name of own) add(primary, normalizeKey(name), field.apiName);
    for (const name of field.aliases ?? []) add(secondary, normalizeKey(name), field.apiName);
    if (isReferenceType(field.type))
      for (const name of [...own, ...(field.aliases ?? [])])
        add(idColumn, `${normalizeKey(name)}id`, field.apiName);
  }
  const pick = (index: Map<string, Set<string>>, key: string) => {
    const hit = index.get(key);
    return hit && hit.size === 1 ? ([...hit][0] ?? null) : null;
  };

  const result: SuggestedMapping[] = [];
  const byField = new Map<string, { column: number; id: boolean }[]>();
  const unnamed: { column: number; key: string }[] = [];
  let recordIdTaken = false;
  for (const [column, header] of headers.entries()) {
    const dottedId = isDottedIdHeader(header);
    const key = normalizeKey(header);
    let field: string | null = null;
    let id = false;
    if (!dottedId && idKeys.has(key) && !recordIdTaken) {
      recordIdTaken = true;
      result.push({ column, field: "id" });
      continue;
    }
    if (!dottedId && idKeys.has(key)) {
      result.push({ column, field: null });
      continue;
    }
    if (dottedId) {
      field = pick(idColumn, key);
      id = field !== null;
    } else if (primary.has(key)) field = pick(primary, key);
    else if (secondary.has(key)) field = pick(secondary, key);
    else if (idColumn.has(key)) {
      field = pick(idColumn, key);
      id = field !== null;
    } else unnamed.push({ column, key });
    result.push({ column, field });
    if (field) byField.set(field, [...(byField.get(field) ?? []), { column, id }]);
  }
  for (const columns of byField.values()) {
    if (columns.length < 2) continue;
    const keep = columns.find((item) => !item.id) ?? columns[0];
    for (const item of columns)
      if (item !== keep) {
        const entry = result[item.column];
        if (entry) entry.field = null;
      }
  }
  const found = unnamed.flatMap(({ column, key }) => {
    const hits = fields.flatMap((field) => {
      const rank = (field.synonyms ?? []).findIndex((name) => normalizeKey(name) === key);
      return rank < 0 ? [] : [{ column, field: field.apiName, rank }];
    });
    return hits.length === 1 ? hits : [];
  });
  for (const { column, field } of found.sort((a, b) => a.rank - b.rank || a.column - b.column)) {
    const entry = result[column];
    if (entry && !result.some((other) => other.field === field)) entry.field = field;
  }
  return result;
}

export interface PicklistChoice {
  displayValue: string;
  storedValue: string;
}

/**
 * Finds the option a raw cell refers to. Exact stored value wins; otherwise the key is
 * compared case-, space-, punctuation- and diacritic-insensitively against the stored
 * value, the display value and any extra labels. An ambiguous key matches nothing.
 */
export function matchPicklistOption<T extends PicklistChoice>(
  options: readonly T[],
  raw: string,
  extraLabels: (option: T) => readonly string[] = () => [],
): T | undefined {
  const exact = options.find((option) => option.storedValue === raw);
  if (exact) return exact;
  const key = normalizeKey(raw);
  if (!key) return undefined;
  const hits = options.filter((option) =>
    [option.storedValue, option.displayValue, ...extraLabels(option)].some(
      (label) => normalizeKey(label) === key,
    ),
  );
  return hits.length === 1 ? hits[0] : undefined;
}

/** Separates the options of a multi-select, or the linked records, in one cell. */
export const OPTION_SEPARATOR = ";";

/** The options a multi-select cell names, or undefined when one of them is unknown. */
export function matchPicklistOptions<T extends PicklistChoice>(
  options: readonly T[],
  raw: string,
  extraLabels?: (option: T) => readonly string[],
): T[] | undefined {
  // A label may hold a comma itself, so commas only separate when semicolons do not explain it.
  for (const separator of [OPTION_SEPARATOR, ","]) {
    const names = raw.split(separator).map((name) => name.trim());
    const found = names
      .filter(Boolean)
      .map((name) => matchPicklistOption(options, name, extraLabels));
    if (found.length && found.every((option) => option !== undefined))
      return [...new Set(found)] as T[];
  }
  return undefined;
}
