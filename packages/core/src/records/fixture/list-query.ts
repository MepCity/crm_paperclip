import { foldCase, sameText } from "../../text";
import {
  type Criteria,
  type CriteriaValue,
  type FieldDefinition,
  isCalculated,
  type ListQuery,
  lookupTargetModules,
  type RecordData,
  type SortSpec,
} from "../contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD, isSystemFieldId } from "../currencies";
import { isMultiLookup, linkedRefs } from "../multi-lookup";
import { isRestrictedId } from "../restricted";
import { firstRecords, type NameKey, sortRecords } from "./query";
import type { FixtureReferenceModule } from "./references";
import { indexedRows } from "./versioned-map";

/**
 * How a list query is answered without reading more than it needs. A record is read (its links
 * named, its calculated fields worked out) only when a condition or the order asks for such a
 * value, or when it is on the page; and a condition for one value finds its records by an index.
 */

type Rows = ReadonlyMap<string, RecordData>;
type Leaf = Exclude<Criteria, { group: readonly Criteria[] }>;
type Fields = ReadonlyMap<string, FieldDefinition>;

/** What a module says about its fields. */
interface ListedModule {
  metadata: { fields: readonly FieldDefinition[] };
  retired: ReadonlySet<string>;
  readRecord?: unknown;
  readFields?: readonly string[];
}

const TEXT_TYPES = ["text", "email", "phone", "website", "autonumber"];
const NUMBER_TYPES = ["integer", "double", "currency"];
const INDEXED_TYPES: ReadonlySet<string> = new Set([...TEXT_TYPES, ...NUMBER_TYPES]);
/** Types whose stored value is the one a reader sees, unless the field is worked out. */
const PLAIN_TYPES: ReadonlySet<string> = new Set([
  ...INDEXED_TYPES,
  ...["textarea", "date", "datetime", "picklist", "boolean", "bigint", "ownerlookup"],
]);

const storedNames = new WeakMap<readonly FieldDefinition[], ReadonlySet<string>>();
/** The fields whose stored value is the one that every read of the record gives. */
export function storedAsShown(module: ListedModule): ReadonlySet<string> {
  const { fields } = module.metadata;
  const known = storedNames.get(fields);
  if (known) return known;
  const { retired, readRecord, readFields } = module;
  const names = new Set<string>();
  // A module that does not tell what it works out has nothing that is certain.
  if (!readRecord || readFields)
    for (const field of fields) {
      const { apiName } = field;
      if (
        PLAIN_TYPES.has(field.dataType) &&
        !field.acceptsJsonArray &&
        !isCalculated(field) &&
        // Scores, segments, territories and currencies get their value when a record is read.
        !("id" in field && typeof field.id === "string" && isSystemFieldId(field.id)) &&
        (field.custom || (apiName !== CURRENCY_FIELD && apiName !== EXCHANGE_RATE_FIELD)) &&
        apiName !== "Tag" &&
        !retired.has(apiName) &&
        !readFields?.includes(apiName)
      )
        names.add(apiName);
    }
  storedNames.set(fields, names);
  return names;
}

const onlyUses = (criteria: Criteria, fits: (name: string) => boolean): boolean =>
  "group" in criteria
    ? criteria.group.every((child) => onlyUses(child, fits))
    : fits(criteria.field);

/** The part of the criteria that the stored record answers, and what needs the record as read. */
export function splitCriteria(
  criteria: Criteria | null | undefined,
  stored: ReadonlySet<string>,
  fields: Fields,
): { stored?: Criteria; shown?: Criteria } {
  if (!criteria) return {};
  // A condition on a field that is not there restricts nothing.
  const fits = (name: string) => stored.has(name) || !fields.has(name);
  if (onlyUses(criteria, fits)) return { stored: criteria };
  if (!("group" in criteria) || criteria.groupOperator !== "and") return { shown: criteria };
  const parts = criteria.group.map((child) => splitCriteria(child, stored, fields));
  const all = (name: "stored" | "shown") => parts.flatMap((part) => part[name] ?? []);
  const [first, rest] = [all("stored"), all("shown")];
  return {
    ...(first.length ? { stored: { groupOperator: "and", group: first } } : {}),
    ...(rest.length ? { shown: { groupOperator: "and", group: rest } } : {}),
  };
}

export interface CandidateSource {
  module: ListedModule;
  rows: Rows;
  /** The module that a lookup names, with its records. */
  target(module: string): (FixtureReferenceModule & { rows: Rows }) | undefined;
  /** What a link to a record that the reader may not see is called. */
  hiddenName: string;
}

const valueKeys =
  (name: string) =>
  ({ fields }: RecordData): string[] => {
    const stored = fields[name];
    return stored == null || stored === "" ? [] : [foldCase(String(stored))];
  };
const linkKeys =
  (name: string) =>
  ({ fields }: RecordData): string[] => {
    const value = fields[name];
    if (Array.isArray(value)) return linkedRefs(value).map(({ id }) => id);
    return typeof value === "object" && value !== null && "id" in value ? [String(value.id)] : [];
  };
const withValue = (rows: Rows, name: string, value: string | number) =>
  indexedRows(rows, `value ${name}`, valueKeys(name), foldCase(String(value)));

/** Text finds a linked record by its id or by its name; a reference by its id. */
function linkCandidates(
  { rows, target, hiddenName }: CandidateSource,
  field: FieldDefinition,
  value: CriteriaValue,
): RecordData[] | undefined {
  const withLink = (id: string) =>
    indexedRows(rows, `link ${field.apiName}`, linkKeys(field.apiName), id);
  if (typeof value === "object" && value !== null)
    return "id" in value && typeof value.id === "string" && !isRestrictedId(value.id)
      ? withLink(value.id)
      : undefined;
  if (typeof value !== "string" || !value || isRestrictedId(value)) return undefined;
  if (sameText(value, hiddenName)) return undefined;
  const found = new Set(withLink(value));
  const names = lookupTargetModules(field);
  if (!names.length) return undefined;
  for (const name of names) {
    const linked = target(name);
    if (!linked) return undefined;
    for (const { id } of withValue(linked.rows, linked.displayNameField, value))
      for (const record of withLink(id)) found.add(record);
  }
  return [...found];
}

function leafCandidates(source: CandidateSource, leaf: Leaf): RecordData[] | undefined {
  const { field: name, comparator, value } = leaf;
  if (comparator !== "equal") return undefined;
  const field = source.module.metadata.fields.find(({ apiName }) => apiName === name);
  if (!field) return undefined;
  if (field.dataType === "lookup" || isMultiLookup(field))
    return isCalculated(field) || source.module.retired.has(name)
      ? undefined
      : linkCandidates(source, field, value);
  if (!INDEXED_TYPES.has(field.dataType) || !storedAsShown(source.module).has(name))
    return undefined;
  if ((typeof value !== "string" && typeof value !== "number") || value === "") return undefined;
  return withValue(source.rows, name, value);
}

/**
 * The only records that `criteria` can match, when they ask for one value of an indexed field;
 * each still has to be compared. Undefined when every record has to be looked at.
 */
export function candidatesFor(
  source: CandidateSource,
  criteria: Criteria | null | undefined,
): RecordData[] | undefined {
  if (!criteria) return undefined;
  if (!("group" in criteria)) return leafCandidates(source, criteria);
  if (criteria.groupOperator === "or") {
    const found = new Set<RecordData>();
    for (const child of criteria.group) {
      const some = candidatesFor(source, child);
      if (!some) return undefined;
      for (const record of some) found.add(record);
    }
    return [...found];
  }
  let fewest: RecordData[] | undefined;
  for (const child of criteria.group) {
    const some = candidatesFor(source, child);
    if (some && (!fewest || some.length < fewest.length)) fewest = some;
  }
  return fewest;
}

/** The records that a query found. Those that nobody asks for are not read. */
export class FoundRecords {
  /** By sort: that it was asked for, then all records in this order. */
  private readonly orders = new Map<string, readonly RecordData[] | "once">();
  private shown: RecordData[] | undefined;

  private constructor(
    private readonly rows: readonly RecordData[],
    /** Absent when `rows` are read already. */
    private readonly read?: (stored: RecordData) => RecordData,
  ) {}
  static stored(rows: readonly RecordData[], read: (stored: RecordData) => RecordData) {
    return new FoundRecords(rows, read);
  }
  static read(rows: RecordData[]) {
    const found = new FoundRecords(rows);
    found.shown = rows;
    return found;
  }

  get size(): number {
    return this.rows.length;
  }
  all(): RecordData[] {
    this.shown ??= this.rows.map((record) => this.read?.(record) ?? record);
    return this.shown;
  }

  /**
   * One page in the order of `sort`; `plain` tells that the order needs only stored values. The
   * first page asked for picks its records; whoever asks again walks through the list, so then
   * all of it is put in order once.
   */
  page(
    sort: SortSpec,
    { page, perPage }: Pick<ListQuery, "page" | "perPage">,
    fields: Fields,
    plain: boolean,
    nameKey?: NameKey,
  ): RecordData[] {
    const key = `${sort.field} ${sort.order}`;
    const [start, end] = [(page - 1) * perPage, page * perPage];
    const stored = plain && !this.shown;
    const rows = stored ? this.rows : this.all();
    const known = this.orders.get(key);
    let records: readonly RecordData[];
    if (known === undefined) {
      records = firstRecords(rows, sort, fields, end, nameKey).slice(start);
      this.orders.set(key, "once");
    } else {
      const ordered = known === "once" ? sortRecords(rows, sort, fields, nameKey) : known;
      this.orders.set(key, ordered);
      records = ordered.slice(start, end);
    }
    return records.map((record) => (stored ? (this.read?.(record) ?? record) : record));
  }
}

/** How many scans of a list one service keeps, and for how long. */
export const SCANS_KEPT = 4;
export const SCAN_AGE_MS = 5_000;
/**
 * The last scans of a service, which lives as long as one request. A caller that walks the pages
 * of a list, or lists and counts the same records, looks through the module once instead of once
 * per page. Every commit replaces the collections in `basis`, so a write is seen at once; the age
 * limit keeps criteria such as "now" right for a service that lives longer.
 */
export class RecentScans {
  private readonly scans = new Map<
    string,
    { basis: readonly unknown[]; at: number; found: FoundRecords }
  >();

  once(
    key: string | undefined,
    basis: () => readonly unknown[],
    now: Date,
    scan: () => FoundRecords,
  ): FoundRecords {
    if (key === undefined) return scan();
    const current = basis();
    const known = this.scans.get(key);
    const age = known ? now.getTime() - known.at : 0;
    if (
      known &&
      age >= 0 &&
      age < SCAN_AGE_MS &&
      known.basis.every((part, index) => part === current[index])
    )
      return known.found;
    const found = scan();
    this.scans.delete(key);
    this.scans.set(key, { basis: current, at: now.getTime(), found });
    for (const oldest of this.scans.keys()) {
      if (this.scans.size <= SCANS_KEPT) break;
      this.scans.delete(oldest);
    }
    return found;
  }
}
