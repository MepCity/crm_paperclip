import { foldCase, sameText } from "../../text";
import { type Calculation, formulasOf } from "../calculated";
import {
  type Criteria,
  type CriteriaValue,
  type FieldDefinition,
  type FieldValue,
  isCalculated,
  type ListQuery,
  lookupTargetModules,
  type RecordData,
  type SortSpec,
} from "../contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD, isSystemFieldId } from "../currencies";
import { isMultiLookup, linkedRefs } from "../multi-lookup";
import { isRestrictedId } from "../restricted";
import {
  firstByRelevance,
  firstRecords,
  isCriteriaToken,
  type NameKey,
  sortRecords,
} from "./query";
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

/** What has to be worked out of a record to know some of its fields. */
export interface RecordPart {
  /** The stored fields it starts from. */
  names: ReadonlySet<string>;
  links: readonly FieldDefinition[];
  /** Whether the tags are asked for, which are kept beside the record. */
  tags: boolean;
  formulas: readonly Calculation[];
}
/**
 * The part of a record that tells the fields `names`: stored values, names of linked records and
 * formulas of those, and tags. Undefined when one of them needs the whole record (totals, scores).
 */
export function partFor(
  module: ListedModule,
  moduleName: string,
  names: Iterable<string>,
): RecordPart | undefined {
  const { metadata, retired, readRecord, readFields } = module;
  if (readRecord && !readFields) return undefined;
  const stored = storedAsShown(module);
  const byName = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const formulas = formulasOf(metadata.fields, moduleName);
  const calculated = new Map(formulas.map((entry) => [entry.field.apiName, entry.formula]));
  const wanted = new Set(names);
  const links: FieldDefinition[] = [];
  // A set goes on with what is added while it is gone through.
  for (const name of wanted) {
    if (stored.has(name)) continue;
    const field = byName.get(name);
    const formula = calculated.get(name);
    if (!field || retired.has(name)) return undefined;
    if (name === "Tag") continue;
    // Stored, or that of the time before there were others; the reader of the part knows it.
    if ((name === CURRENCY_FIELD || name === EXCHANGE_RATE_FIELD) && !readFields?.includes(name))
      continue;
    if (formula) for (const used of formula.uses) wanted.add(used);
    else if (
      (field.dataType === "lookup" || isMultiLookup(field)) &&
      !isCalculated(field) &&
      !("id" in field && typeof field.id === "string" && isSystemFieldId(field.id)) &&
      !readFields?.includes(name)
    )
      links.push(field);
    else return undefined;
  }
  return {
    names: wanted,
    links,
    tags: wanted.has("Tag"),
    formulas: formulas.filter(({ field }) => wanted.has(field.apiName)),
  };
}
/** So many different answers are kept; a field that has more of them is worked out each time. */
const ANSWERS_KEPT = 10_000;
/**
 * `answer` asked once for all records that hold the same in the fields of `part`: thousands of
 * contacts name the same few accounts. Only while what the links lead to stays as it is.
 */
export function onceForSame(
  { names, tags }: RecordPart,
  answer: (stored: RecordData) => boolean,
): (stored: RecordData) => boolean {
  if (tags) return answer;
  let kept = 0;
  const ask = (answers: Map<string, boolean>, key: string, stored: RecordData) => {
    const known = answers.get(key);
    if (known !== undefined) return known;
    const own = answer(stored);
    if (kept++ < ANSWERS_KEPT) answers.set(key, own);
    return own;
  };
  const answers = new Map<string, boolean>();
  /** By module; a key that has to be put together for each record costs more than the rest. */
  const linked = new Map<string, Map<string, boolean>>();
  const [only] = names.size === 1 ? names : [];
  const keyOf = (value: FieldValue | undefined): string | undefined => {
    if (value === undefined) return "";
    if (typeof value !== "object" || value === null) return `${typeof value} ${value}`;
    if (!("id" in value) || !("module" in value)) return undefined;
    return typeof value.id === "string" ? `link ${value.module} ${value.id}` : undefined;
  };
  return (stored) => {
    const value = only === undefined ? undefined : stored.fields[only];
    if (typeof value === "object" && value !== null && "id" in value && "module" in value) {
      const { id, module } = value;
      if (typeof id === "string" && typeof module === "string") {
        let own = linked.get(module);
        if (!own) {
          own = new Map();
          linked.set(module, own);
        }
        return ask(own, id, stored);
      }
    }
    let key = "";
    for (const name of names) {
      const part = keyOf(stored.fields[name]);
      if (part === undefined) return answer(stored);
      key += names.size > 1 ? `${part.length} ${part}` : part;
    }
    return ask(answers, key, stored);
  };
}
/**
 * `read` asked once for all records with the same link in `field`, the only field it reads: what
 * the link shows, to this reader, does not depend on the record that holds it. Only while what
 * the links lead to stays as it is.
 */
export function onceForLink(
  field: string,
  read: (stored: RecordData) => RecordData,
): (stored: RecordData) => RecordData {
  /** By module, by id: the fields as they are shown. */
  const linked = new Map<string, Map<string, RecordData["fields"]>>();
  return (stored) => {
    const value = stored.fields[field];
    if (typeof value !== "object" || value === null || !("id" in value) || !("module" in value))
      return read(stored);
    const { id, module } = value;
    if (typeof id !== "string" || typeof module !== "string") return read(stored);
    let own = linked.get(module);
    if (!own) {
      own = new Map();
      linked.set(module, own);
    }
    let fields = own.get(id);
    if (!fields) {
      fields = read(stored).fields;
      own.set(id, fields);
    }
    return { id: stored.id, fields };
  };
}
/** The fields that criteria compare; undefined when a condition looks at more than its field. */
export function comparedFields(
  criteria: readonly Criteria[],
  fields: Fields,
): Set<string> | undefined {
  const names = new Set<string>();
  const collect = (one: Criteria): boolean => {
    if ("group" in one) return one.group.every(collect);
    // The current time is compared with the end of a day where the record says so.
    if (isCriteriaToken(one.value) && one.value.token === "CURRENTTIME") return false;
    if (fields.has(one.field)) names.add(one.field);
    return true;
  };
  return criteria.every(collect) ? names : undefined;
}

/** Lets others work once in a while; see `turnTaker`. */
export type Pause = () => Promise<void> | undefined;
/** How many rows are looked at before the clock is. */
const ROWS_PER_LOOK = 32;
export async function eachRow<T, R>(
  rows: readonly T[],
  pause: Pause,
  take: (row: T) => R | undefined,
): Promise<R[]> {
  const taken: R[] = [];
  for (let index = 0; index < rows.length; index++) {
    const result = take(rows[index] as T);
    if (result !== undefined) taken.push(result);
    if (index % ROWS_PER_LOOK) continue;
    const wait = pause();
    if (wait) await wait;
  }
  return taken;
}

export interface CandidateSource {
  module: ListedModule;
  /** The fields that the reader sees as they are stored. */
  plain: ReadonlySet<string>;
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
/** The records whose lookup `field` names the record `id` of any module. */
export const linkedTo = (rows: Rows, field: string, id: string): RecordData[] =>
  indexedRows(rows, `link ${field}`, linkKeys(field), id);
const withValue = (rows: Rows, name: string, value: string | number) =>
  indexedRows(rows, `value ${name}`, valueKeys(name), foldCase(String(value)));

/** Text finds a linked record by its id or by its name; a reference by its id. */
function linkCandidates(
  { rows, target, hiddenName }: CandidateSource,
  field: FieldDefinition,
  value: CriteriaValue,
): RecordData[] | undefined {
  const withLink = (id: string) => linkedTo(rows, field.apiName, id);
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
  if (!INDEXED_TYPES.has(field.dataType) || !source.plain.has(name)) return undefined;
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

/** What an order needs of a record, with the record that it comes from. */
type SortedPart = RecordData & { stored: RecordData };

/** The records that a query found. Those that nobody asks for are not read. */
export class FoundRecords {
  /** By sort: that it was asked for, then all records in this order. */
  private readonly orders = new Map<string, readonly RecordData[] | "once">();
  private shown: RecordData[] | undefined;
  /** By field: what the order of that field needs of each record. */
  private readonly parts = new Map<string, readonly SortedPart[]>();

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

  /** The same records without what was worked out of them, for an order of another kind. */
  apart(): FoundRecords {
    return new FoundRecords(this.rows, this.read);
  }

  get size(): number {
    return this.rows.length;
  }
  all(): RecordData[] {
    this.shown ??= this.rows.map((record) => this.read?.(record) ?? record);
    return this.shown;
  }

  /** Reads all records, or only what the order of `field` needs when `part` tells that. */
  async prepare(
    field: string,
    part: ((stored: RecordData) => RecordData) | undefined,
    pause: Pause,
  ): Promise<void> {
    if (this.shown || this.parts.has(field)) return;
    if (part)
      this.parts.set(
        field,
        await eachRow(this.rows, pause, (stored) => ({ ...part(stored), stored })),
      );
    else this.shown = await eachRow(this.rows, pause, (record) => this.read?.(record) ?? record);
  }
  /** What `part` gives of each record; the whole records when they are read already. */
  async parted(part: (stored: RecordData) => RecordData, pause: Pause): Promise<RecordData[]> {
    return this.shown ?? eachRow(this.rows, pause, part);
  }
  /** Whether `page` still has to read every record for an order by this field. */
  unread(field: string): boolean {
    return !this.shown && !this.parts.has(field);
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
    const parts = this.shown ? undefined : this.parts.get(sort.field);
    const stored = plain && !this.shown;
    const rows = stored ? this.rows : (parts ?? this.all());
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
    if (!stored && !parts) return [...records];
    return records.map((record) => {
      const own = parts ? (record as SortedPart).stored : record;
      return this.read?.(own) ?? own;
    });
  }

  /** One page ordered by relevance score desc, Modified_Time desc, id desc; reads only the page. */
  pageByRelevance(
    scoreOf: (record: RecordData) => number,
    modifiedTimeReadable: boolean,
    { page, perPage }: Pick<ListQuery, "page" | "perPage">,
  ): RecordData[] {
    const [start, end] = [(page - 1) * perPage, page * perPage];
    const source = this.shown ?? this.rows;
    const records = firstByRelevance(source, scoreOf, modifiedTimeReadable, end).slice(start);
    if (this.shown) return records;
    return records.map((record) => this.read?.(record) ?? record);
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
    { basis: readonly unknown[]; at: number; found: Promise<FoundRecords> }
  >();

  once(
    key: string | undefined,
    basis: () => readonly unknown[],
    now: Date,
    scan: () => Promise<FoundRecords>,
  ): Promise<FoundRecords> {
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
    found.catch(() => {
      if (this.scans.get(key)?.found === found) this.scans.delete(key);
    });
    this.scans.delete(key);
    this.scans.set(key, { basis: current, at: now.getTime(), found });
    for (const oldest of this.scans.keys()) {
      if (this.scans.size <= SCANS_KEPT) break;
      this.scans.delete(oldest);
    }
    return found;
  }
}
