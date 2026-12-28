import {
  ConflictError,
  errorText,
  RecordLockedError,
  RecordLockedForApprovalError,
  ValidationError,
} from "../../errors";
import { htmlToPlainText } from "../../mail/html-text";
import { foldCase, hasWordStart, searchKey, searchTerms } from "../../text";
import type { DuplicateGroup, FieldDefinition, FieldValue, RecordData } from "../contract";
import { isMultiLookup, linkedRefs } from "../multi-lookup";

const searchableTypes = new Set([
  "text",
  "textarea",
  "phone",
  "email",
  "multiselectpicklist",
  "integer",
  "currency",
  "double",
  "bigint",
  "autonumber",
  "website",
  "lookup",
  "multi_module_lookup",
  "multiselectlookup",
]);

export function searchableText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(searchableText).join(" ");
  if (typeof value === "object") return "name" in value ? String(value.name ?? "") : "";
  return String(value);
}

/** Fields a global search reads, or only the record name; `hidden` ones never. */
export function globalSearchFields(
  fields: readonly FieldDefinition[],
  nameField?: string,
  hidden?: ReadonlySet<string>,
): FieldDefinition[] {
  return fields.filter(
    (field) =>
      (!field.acceptsJsonArray ||
        field.dataType === "multiselectpicklist" ||
        isMultiLookup(field)) &&
      (nameField ? field.apiName === nameField : searchableTypes.has(field.dataType)) &&
      !hidden?.has(field.apiName),
  );
}

/** Keeps the texts of two fields apart, so typed text never matches across them. */
const FIELD_BREAK = "\0";
/**
 * Search keys by field list and stored row. A write replaces the row it changes, so a row that is
 * still the same object still has the same key; dropped rows take their key with them.
 */
const storedKeys = new Map<string, WeakMap<RecordData, string>>();

/** Reads the search key of a stored row over `names`, computed once per row. */
export function storedSearchKeys(
  names: readonly string[],
  textOf?: (name: string, value: FieldValue | undefined) => string,
  cacheTag?: string,
): (record: RecordData) => string {
  const list = cacheTag ? `${cacheTag}:${names.join()}` : names.join();
  const known = storedKeys.get(list) ?? new WeakMap<RecordData, string>();
  storedKeys.set(list, known);
  return (record) => {
    let key = known.get(record);
    if (key === undefined) {
      const texts = names
        .map((name) =>
          textOf ? textOf(name, record.fields[name]) : searchableText(record.fields[name]),
        )
        .filter(Boolean);
      key = searchKey(texts.join(FIELD_BREAK));
      known.set(record, key);
    }
    return key;
  };
}

const MULTI_SPACE = /\s{2,}/g;
const EDGE_OR_MULTI_SPACE = /^\s|\s$|\s{2}/;

function normalizeRelevanceKey(key: string): string {
  return EDGE_OR_MULTI_SPACE.test(key) ? key.trim().replace(MULTI_SPACE, " ") : key;
}

/**
 * Scores a stored record against `text` using the same Turkish/accent folding as search:
 * 4 = exact name match, 3 = name starts with text, 2 = word in name starts with text,
 * 1 = name contains text, 0.5 = all word prefixes appear in the name,
 * 0 = match in another field (or hidden/empty name).
 * For lookups, 5 = exact name including accents and internal spaces.
 * Reuses the per-row WeakMap key cache so scoring 100k matched rows avoids re-folding strings.
 */
export function searchRelevanceScorer(
  nameField: string | undefined,
  text: string,
  { preferExactName = false } = {},
): (record: RecordData) => number {
  const needle = normalizeRelevanceKey(searchKey(text));
  if (!nameField || !needle) return () => 0;
  const terms = searchTerms(text);
  const checkPrefixes = terms.length > 1 || (terms.length === 1 && terms[0] !== needle);
  const nameKeyOf = storedSearchKeys([nameField]);
  const exactKey = preferExactName ? foldCase(text.trim()) : undefined;
  return (record) => {
    const raw = nameKeyOf(record);
    if (!raw) return 0;
    const nameKey = normalizeRelevanceKey(raw);
    if (!nameKey) return 0;
    if (nameKey === needle)
      return exactKey !== undefined &&
        foldCase(searchableText(record.fields[nameField]).trim()) === exactKey
        ? 5
        : 4;
    if (nameKey.startsWith(needle)) return 3;
    if (hasWordStart(nameKey, needle)) return 2;
    if (nameKey.includes(needle)) return 1;
    if (checkPrefixes && terms.every((term) => hasWordStart(nameKey, term))) return 0.5;
    return 0;
  };
}

/**
 * Global search over notes: searches only visible title/content fields and strips note HTML
 * before folding so markup tags and attributes never produce false matches.
 */
export function noteSearchMatcher(
  fields: readonly FieldDefinition[],
  text: string,
): (record: RecordData) => boolean {
  const terms = searchTerms(text);
  const names = fields.map((field) => field.apiName);
  if (!names.length) return () => false;
  // Caches stripped plain-text keys per stored note row so repeated queries do not re-parse HTML.
  const keyOf = storedSearchKeys(
    names,
    (name, value) =>
      name === "Note_Content" && typeof value === "string"
        ? htmlToPlainText(value)
        : searchableText(value),
    "notes",
  );
  return (record) => {
    const key = keyOf(record);
    return terms.every((term) => hasWordStart(key, term));
  };
}

/**
 * Global search over stored rows: every typed word must begin a word of some field, not
 * necessarily the same one. Lookups count by the current name of their target, which
 * `lookupName` gives without what the reader may not see; `read` adds computed values.
 */
export function globalSearchMatcher(
  fields: readonly FieldDefinition[],
  text: string,
  lookupName: (value: FieldValue, field: FieldDefinition) => string,
  read?: (record: RecordData) => RecordData,
): (record: RecordData) => boolean {
  const terms = searchTerms(text);
  const isLookup = (field: FieldDefinition) =>
    field.dataType === "lookup" || field.dataType === "multi_module_lookup" || isMultiLookup(field);
  const lookups = fields.filter(isLookup);
  const own = fields.filter((field) => !isLookup(field)).map((field) => field.apiName);
  const keyOf = storedSearchKeys(own);
  const inText = (text: string) => {
    const key = searchKey(text);
    return terms.filter((term) => hasWordStart(key, term));
  };
  /** By field and record: the words its name has. Thousands of records name the same few others. */
  type Known = { module: unknown; name: unknown; words: readonly string[] };
  const linked = new Map(lookups.map((field) => [field, new Map<unknown, Known>()]));
  const inName = (value: FieldValue, field: FieldDefinition) => {
    if (typeof value !== "object" || value === null || !("id" in value) || !("module" in value))
      return inText(lookupName(value, field));
    const links = linked.get(field);
    const { module, id, name } = value as { module: unknown; id: unknown; name?: unknown };
    const known = links?.get(id);
    if (known && known.module === module && known.name === name) return known.words;
    const words = inText(lookupName(value, field));
    links?.set(id, { module, name, words });
    return words;
  };
  return (record) => {
    const key = keyOf(record);
    let missing = terms.filter((term) => !hasWordStart(key, term));
    if (!missing.length) return true;
    for (const field of lookups) {
      const value = record.fields[field.apiName];
      if (value == null) continue;
      for (const one of isMultiLookup(field) ? linkedRefs(value) : [value]) {
        const words = inName(one, field);
        if (words.length) missing = missing.filter((term) => !words.includes(term));
      }
      if (!missing.length) return true;
    }
    if (!read) return false;
    const names: string[] = [];
    const shown = read(record);
    if (shown !== record)
      for (const name of own)
        if (shown.fields[name] !== record.fields[name])
          names.push(searchableText(shown.fields[name]));
    const words = inText(names.join(FIELD_BREAK));
    return missing.every((term) => words.includes(term));
  };
}

export function duplicateKey(value: unknown): string | null {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return null;
  if (Array.isArray(value)) return JSON.stringify(value.map(duplicateKey).sort());
  if (typeof value === "object" && "id" in value && "module" in value)
    return JSON.stringify([value.module, value.id]);
  return foldCase(String(value));
}

/** Opaque JSON equality keeps array order and scalar types, ignoring object key order. */
export function fieldValueKey(value: unknown, field: FieldDefinition): string | null {
  if (isMultiLookup(field)) return duplicateKey(linkedRefs(value));
  if (!field.acceptsJsonArray && field.dataType !== "ALARM" && field.dataType !== "RRULE")
    return duplicateKey(value);
  if (value == null) return null;
  const canonical = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(canonical);
    if (item !== null && typeof item === "object")
      return Object.fromEntries(
        Object.entries(item)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, canonical(child)]),
      );
    return item;
  };
  return JSON.stringify(canonical(value));
}
// Identity and the write lock are never values a caller can choose during a merge.
const neverConflictFields = new Set(["id", "Locked__s"]);

export function duplicateGroups(
  records: readonly RecordData[],
  fields: readonly string[],
  metadata: readonly FieldDefinition[],
  managed: ReadonlySet<string>,
): DuplicateGroup[] {
  if (
    fields.length < 1 ||
    fields.length > 3 ||
    new Set(fields).size !== fields.length ||
    fields.some((name) => !metadata.some((field) => field.apiName === name))
  )
    throw new ValidationError({
      fields: [
        errorText("dedupDistinctFields", "Choose between one and three distinct known fields."),
      ],
    });
  const groups = new Map<string, RecordData[]>();
  for (const record of records) {
    const parts = fields.map((name) =>
      fieldValueKey(
        record.fields[name],
        metadata.find((field) => field.apiName === name) as FieldDefinition,
      ),
    );
    if (parts.some((part) => part === null)) continue;
    const key = JSON.stringify(parts);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      records: group,
      // Identity, attribution, the lock flag and computed names
      // differ independently of business conflicts.
      conflictFields: metadata
        .filter(
          (field) =>
            !neverConflictFields.has(field.apiName) &&
            !managed.has(field.apiName) &&
            // Merged records keep the links of all of them.
            !isMultiLookup(field) &&
            new Set(
              group
                .map((record) => fieldValueKey(record.fields[field.apiName], field))
                .filter((key) => key !== null),
            ).size > 1,
        )
        .map((field) => field.apiName),
    }));
}

/** A lock or unique collision blocks one group; any other merge failure is a bug. */
export function isDeferredMergeRejection(error: unknown): boolean {
  return (
    error instanceof RecordLockedError ||
    error instanceof RecordLockedForApprovalError ||
    error instanceof ConflictError ||
    (error instanceof ValidationError && error.reason === "rule")
  );
}

/**
 * A lookup copied into the master by the automatic merge must not aim at a record of its own
 * group: the duplicates disappear and the master would end up pointing at itself.
 */
export function pointsAtGroupMember(
  value: unknown,
  module: string,
  members: ReadonlySet<string>,
): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "module" in value &&
    "id" in value &&
    value.module === module &&
    members.has(String(value.id))
  );
}

export function automaticMaster(records: readonly RecordData[]): RecordData {
  const timestamp = (record: RecordData, name: string) => {
    const parsed = Date.parse(String(record.fields[name] ?? ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return [...records].sort(
    (a, b) =>
      timestamp(b, "Last_Activity_Time") - timestamp(a, "Last_Activity_Time") ||
      timestamp(b, "Modified_Time") - timestamp(a, "Modified_Time"),
  )[0] as RecordData;
}
