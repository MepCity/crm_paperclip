import { isRecordDay, toRecordInstant, zonedDay } from "../format";
import { isClosed } from "../masking/model";
import { isAllDayValue, storedInstant } from "../records/activities";
import type {
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
} from "../records/contract";
import { EXCHANGE_RATE_FIELD, homeAmount } from "../records/currencies";
import { linkedRefs } from "../records/multi-lookup";
import { compareText, foldCase } from "../text";
import {
  type Column,
  type Condition,
  columnKey,
  parseQuery,
  QUERY_LIMITS,
  QueryError,
  type QueryProblem,
  type Test,
  type Value,
} from "./language";

export type QueryValue = string | number | boolean | null;
/** What a run hands over for the names in `{{…}}`; a list stands for many values of an `in`. */
export type QueryParams = Readonly<Record<string, QueryValue | readonly QueryValue[]>>;

/** How values of a field are compared. */
type Kind =
  | "text"
  | "number"
  | "long"
  | "date"
  | "datetime"
  | "boolean"
  | "id"
  | "choices"
  | "links"
  | "none";
const KINDS: Partial<Record<FieldDefinition["dataType"], Kind>> = {
  text: "text",
  textarea: "text",
  email: "text",
  phone: "text",
  website: "text",
  autonumber: "text",
  picklist: "text",
  integer: "number",
  double: "number",
  currency: "number",
  bigint: "long",
  date: "date",
  datetime: "datetime",
  boolean: "boolean",
  lookup: "id",
  ownerlookup: "id",
  multi_module_lookup: "id",
  multiselectpicklist: "choices",
  multiselectlookup: "links",
};
const kindOf = (field: FieldDefinition): Kind => {
  const kind = KINDS[field.dataType] ?? "none";
  return field.acceptsJsonArray && kind !== "links" ? "choices" : kind;
};

/** The record of the query's module, then one per related module; null without one. */
export type Row = readonly (RecordData | null)[];
export interface Relation {
  /** Place in the row of the record that names this one, and the field that names it. */
  from: number;
  link: string;
  module: ModuleApiName;
}
export interface PlannedField {
  slot: number;
  name: string;
  field: FieldDefinition;
  kind: Kind;
}
export interface PlannedColumn extends PlannedField {
  key: string;
  aggregate?: Column["aggregate"];
}
export interface PlannedTest {
  /** The last place of the row it looks at. */
  slot: number;
  holds: (row: Row) => boolean;
}
export interface Plan {
  module: ModuleApiName;
  relations: readonly Relation[];
  /** Fields the work needs of each record, by place in the row. */
  fields: readonly ReadonlySet<string>[];
  columns: readonly PlannedColumn[];
  tests: readonly PlannedTest[];
  groupBy: readonly PlannedField[];
  orderBy: readonly (PlannedColumn & { descending: boolean })[];
  grouped: boolean;
  limit: number;
  offset: number;
}

const ID: FieldDefinition = {
  apiName: "id",
  label: "id",
  dataType: "bigint",
  required: false,
  readOnly: true,
  unique: true,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
};

export const heldValue = (row: Row, { slot, name }: Pick<PlannedField, "slot" | "name">) => {
  const record = row[slot];
  if (!record) return null;
  return name === "id" ? record.id : (record.fields[name] ?? null);
};
const idOf = (value: FieldValue): string | null => {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null || !("id" in value)) return null;
  return typeof value.id === "string" ? value.id : null;
};

/** The value a field is sorted and grouped by; amounts of money count in the home currency. */
export function plainValue(row: Row, planned: PlannedField): string | number | boolean | null {
  const value = heldValue(row, planned);
  if (value === null || value === "") return null;
  const record = row[planned.slot];
  if (planned.kind === "number" && typeof value === "number")
    return planned.field.dataType === "currency" && record
      ? homeAmount(record.fields, value)
      : value;
  if (planned.kind === "id") {
    if (typeof value === "object" && "name" in value && typeof value.name === "string")
      return value.name || null;
    return idOf(value);
  }
  if (planned.kind === "datetime" && record && isAllDayValue(record, planned.name))
    return String(value).slice(0, 10);
  return typeof value === "object" ? null : value;
}

export function comparePlain(
  kind: Kind,
  left: ReturnType<typeof plainValue>,
  right: ReturnType<typeof plainValue>,
): number {
  if (typeof left === "string" && typeof right === "string") {
    if (kind === "long")
      return left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
    if (kind === "text" || kind === "id") return compareText(left, right);
  }
  if (left === right || left === null || right === null) return 0;
  return left < right ? -1 : 1;
}

export async function planQuery(
  text: string,
  {
    getModule,
    params = {},
    timeZone,
    checkOnly = false,
  }: {
    getModule: (module: ModuleApiName) => Promise<ModuleMetadata | null>;
    params?: QueryParams;
    timeZone: string;
    /** Accepts names without a value, for a text that is only being saved. */
    checkOnly?: boolean;
  },
): Promise<Plan> {
  const query = parseQuery(text);
  const fail = (problem: QueryProblem, at: number, found = "", max = 0): never => {
    throw new QueryError(problem, at, text, found, max);
  };
  const known = new Map<string, ReadonlyMap<string, FieldDefinition> | null>();
  const fieldsOf = async (module: string) => {
    const seen = known.get(module);
    if (seen !== undefined) return seen;
    const metadata = await getModule(module);
    const fields = metadata && new Map(metadata.fields.map((field) => [field.apiName, field]));
    known.set(module, fields);
    return fields;
  };
  if (!(await fieldsOf(query.module))) fail("queryModule", query.moduleAt, query.module);

  const relations: Relation[] = [];
  const modules: string[] = [query.module];
  const needed: Set<string>[] = [new Set()];
  const resolve = async (path: readonly string[], at: number): Promise<PlannedField> => {
    let slot = 0;
    for (const link of path.slice(0, -1)) {
      const field = (await fieldsOf(modules[slot] as string))?.get(link);
      const module = field?.dataType === "lookup" ? field.lookup?.module : undefined;
      if (!module || !(await fieldsOf(module))) return fail("queryField", at, path.join("."));
      let place = relations.findIndex((item) => item.from === slot && item.link === link);
      if (place < 0) {
        if (relations.length >= QUERY_LIMITS.relations)
          return fail("queryTooMany", at, "relations", QUERY_LIMITS.relations);
        relations.push({ from: slot, link, module });
        modules.push(module);
        needed.push(new Set());
        needed[slot]?.add(link);
        place = relations.length - 1;
      }
      slot = place + 1;
    }
    const name = path.at(-1) as string;
    const field = name === "id" ? ID : (await fieldsOf(modules[slot] as string))?.get(name);
    // A field hidden from this person is answered like one that does not exist.
    if (!field) return fail("queryField", at, path.join("."));
    const kind = kindOf(field);
    if (kind === "none") return fail("queryFieldKind", at, path.join("."));
    if (name !== "id") needed[slot]?.add(name);
    if (kind === "datetime") needed[slot]?.add("All_day");
    if (field.dataType === "currency") needed[slot]?.add(EXCHANGE_RATE_FIELD);
    return { slot, name, field, kind };
  };

  /** A field the query decides by; one that shows only its mask would tell its value that way. */
  const deciding = async (path: readonly string[], at: number) => {
    const planned = await resolve(path, at);
    return isClosed(planned.field) ? fail("queryFieldKind", at, path.join(".")) : planned;
  };

  const given = (value: Value, at: number): readonly QueryValue[] => {
    if (typeof value !== "object") return [value];
    const found = Object.hasOwn(params, value.param) ? params[value.param] : undefined;
    if (found === undefined || found === null || found === "") {
      if (checkOnly) return [];
      return fail("queryParam", at, value.param);
    }
    return Array.isArray(found) ? found : [found as QueryValue];
  };
  /** One value as the field is compared; undefined only while a text is being checked. */
  const expected = (value: Value, { field, kind }: PlannedField, at: number) => {
    const [raw, ...more] = given(value, at);
    if (raw === undefined && checkOnly) return;
    if (more.length || raw === null || raw === undefined) return fail("queryValue", at);
    const fits = fitted(raw, kind);
    return fits === undefined ? fail("queryValue", at, `${field.apiName}: ${raw}`) : fits;
  };

  const compile = async (condition: Condition): Promise<PlannedTest> => {
    if (!("op" in condition)) {
      const every = "all" in condition;
      const parts = await inTurn(every ? condition.all : condition.any, compile);
      return {
        slot: Math.max(...parts.map(({ slot }) => slot)),
        holds: every
          ? (row) => parts.every(({ holds }) => holds(row))
          : (row) => parts.some(({ holds }) => holds(row)),
      };
    }
    const { at } = condition;
    const planned = await deciding(condition.path, at);
    const refuse = () => fail("queryCompare", at, `${condition.path.join(".")} ${condition.op}`);
    return {
      slot: planned.slot,
      holds: testOf(condition, planned, timeZone, {
        refuse,
        one: (value) => expected(value, planned, at),
        many: (values) =>
          values
            .flatMap((value) => given(value, at).map((item) => item))
            .map((item) => (item === null ? fail("queryValue", at) : item))
            .map((item) => expected(item, planned, at))
            .filter((item) => item !== undefined),
      }),
    };
  };

  const column = async (item: Column, find = resolve): Promise<PlannedColumn> => {
    const planned = await (item.aggregate ? deciding : find)(item.path, item.at);
    const numeric = planned.kind === "number";
    const ordered = numeric || planned.kind === "date" || planned.kind === "datetime";
    if (
      (item.aggregate === "SUM" || item.aggregate === "AVG" ? !numeric : false) ||
      ((item.aggregate === "MIN" || item.aggregate === "MAX") && !ordered)
    )
      fail("queryAggregate", item.at, columnKey(item));
    return {
      ...planned,
      key: columnKey(item),
      ...(item.aggregate ? { aggregate: item.aggregate } : {}),
    };
  };
  const columns = await inTurn(query.columns, (item) => column(item));
  const keys = new Set<string>();
  for (const [index, { key }] of columns.entries()) {
    if (keys.has(key)) fail("queryUnexpected", query.columns[index]?.at ?? 0, key);
    keys.add(key);
  }
  const { where } = query;
  const tests = where ? await inTurn("all" in where ? where.all : [where], compile) : [];
  const groupBy = await inTurn(query.groupBy, ({ path, at }) => deciding(path, at));
  const orderBy = await inTurn(query.orderBy, async (item) => {
    const alias = query.columns.find((entry) => entry.alias && entry.alias === item.path.join("."));
    const base = alias && !item.aggregate ? { ...alias, at: item.at } : item;
    return { ...(await column(base, deciding)), descending: item.order === "desc" };
  });
  const grouped = groupBy.length > 0 || columns.some(({ aggregate }) => aggregate);
  if (grouped) {
    const same = (a: PlannedField, b: PlannedField) => a.slot === b.slot && a.name === b.name;
    for (const [list, source] of [
      [columns, query.columns],
      [orderBy, query.orderBy],
    ] as const)
      for (const [index, item] of list.entries())
        if (!item.aggregate && !groupBy.some((entry) => same(entry, item)))
          fail("queryGroup", source[index]?.at ?? 0, item.key);
  } else {
    const wrong = orderBy.findIndex(({ aggregate }) => aggregate);
    if (wrong >= 0) fail("queryGroup", query.orderBy[wrong]?.at ?? 0, orderBy[wrong]?.key);
  }

  const amount = (value: typeof query.limit, otherwise: number, max: number, what: string) => {
    if (value === undefined) return otherwise;
    const [raw] = given(value, text.length);
    if (raw === undefined) return otherwise;
    const number = typeof raw === "string" && /^\d{1,9}$/.test(raw) ? Number(raw) : raw;
    if (typeof number !== "number" || !Number.isInteger(number) || number < 0)
      return fail("queryValue", text.length, what);
    return number > max ? fail("queryRange", text.length, what, max) : number;
  };
  return {
    module: query.module,
    relations,
    fields: needed,
    columns,
    tests,
    groupBy,
    orderBy,
    grouped,
    limit: amount(query.limit, QUERY_LIMITS.defaultRows, QUERY_LIMITS.rows, "limit"),
    offset: amount(query.offset, 0, QUERY_LIMITS.offset, "offset"),
  };
}

async function inTurn<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const item of items) out.push(await work(item));
  return out;
}

/** A value as the kind compares it. Values typed in a form arrive as text. */
function fitted(raw: string | number | boolean, kind: Kind): string | number | boolean | undefined {
  const text = String(raw).trim();
  switch (kind) {
    case "text":
    case "choices":
      return typeof raw === "boolean" ? undefined : String(raw);
    case "id":
    case "links":
      return typeof raw === "boolean" || !text ? undefined : text;
    case "number":
      return typeof raw !== "boolean" && /^-?\d{1,16}(\.\d{1,9})?$/.test(text)
        ? Number(text)
        : undefined;
    case "long":
      return typeof raw !== "boolean" && /^-?\d{1,30}$/.test(text) ? text : undefined;
    case "date":
      return isRecordDay(text) ? text : undefined;
    case "datetime":
      return isRecordDay(text) ? text : (toRecordInstant(text) ?? undefined);
    case "boolean":
      return text === "true" ? true : text === "false" ? false : undefined;
    case "none":
      return;
  }
}

type Expected = string | number | boolean;

function testOf(
  test: Test,
  planned: PlannedField,
  timeZone: string,
  read: {
    refuse: () => never;
    one: (value: Value) => Expected | undefined;
    many: (values: readonly Value[]) => Expected[];
  },
): (row: Row) => boolean {
  const { kind } = planned;
  const stored = (row: Row) => {
    const value = heldValue(row, planned);
    return value === "" || (Array.isArray(value) && !value.length) ? null : value;
  };
  if (test.op === "is null") return (row) => stored(row) === null;
  if (test.op === "is not null") return (row) => stored(row) !== null;

  if (test.op === "like" || test.op === "not like") {
    if (kind !== "text") return read.refuse();
    const wanted = foldCase(String(read.one(test.value) ?? ""));
    const { start, end } = test;
    const fits = (row: Row) => {
      const value = stored(row);
      if (typeof value !== "string") return false;
      const folded = foldCase(value);
      if (start && end) return folded.includes(wanted);
      if (start) return folded.endsWith(wanted);
      return end ? folded.startsWith(wanted) : folded === wanted;
    };
    return test.op === "like" ? fits : (row) => !fits(row);
  }

  /** -1, 0 or 1 for a value before, at or after what the text names; null when there is none. */
  const place = (row: Row, wanted: Expected): number | null => {
    const value = stored(row);
    if (value === null) return null;
    const order = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
    if (kind === "number") return typeof value === "number" ? order(value, wanted as number) : null;
    if (kind === "long" && typeof value === "string") {
      const [a, b] = [BigInt(/^-?\d+$/.test(value) ? value : 0), BigInt(String(wanted))];
      return a < b ? -1 : a > b ? 1 : 0;
    }
    if (typeof value !== "string") return null;
    if (kind === "date") return order(value, String(wanted));
    const record = row[planned.slot];
    if (kind !== "datetime" || !record) return null;
    if (isRecordDay(wanted)) {
      const day = isAllDayValue(record, planned.name)
        ? value.slice(0, 10)
        : zonedDay(Date.parse(value), timeZone);
      return order(day, wanted);
    }
    return order(storedInstant(record, planned.name, value, timeZone), Date.parse(String(wanted)));
  };
  const equals = (row: Row, wanted: Expected): boolean => {
    const value = stored(row);
    if (value === null) return false;
    switch (kind) {
      case "text":
        return typeof value === "string" && foldCase(value) === foldCase(String(wanted));
      case "boolean":
        return value === wanted;
      case "id":
        return idOf(value) === wanted;
      case "links":
        return linkedRefs(value).some(({ id }) => id === wanted);
      case "choices":
        return (
          Array.isArray(value) &&
          value.some(
            (item) =>
              (item && typeof item === "object" && "id" in item ? item.id : item) === wanted,
          )
        );
      default:
        return place(row, wanted) === 0;
    }
  };
  if (test.op === "in" || test.op === "not in") {
    if (kind === "boolean") return read.refuse();
    const wanted = read.many(test.values);
    if (wanted.length > QUERY_LIMITS.values) return read.refuse();
    // One look-up for plain texts and ids, however long the list is.
    const plain =
      kind === "text"
        ? new Set(wanted.map((item) => foldCase(String(item))))
        : kind === "id"
          ? new Set(wanted.map(String))
          : null;
    const any = (row: Row) => {
      if (!plain) return wanted.some((item) => equals(row, item));
      const value = stored(row);
      if (value === null) return false;
      const own = kind === "text" ? foldCase(String(value)) : idOf(value);
      return own !== null && plain.has(own);
    };
    return test.op === "in" ? any : (row) => !any(row);
  }
  const ordered = kind === "number" || kind === "long" || kind === "date" || kind === "datetime";
  if (test.op === "between" || test.op === "not between") {
    if (!ordered) return read.refuse();
    const [from, to] = [read.one(test.from), read.one(test.to)];
    return (row) => {
      if (from === undefined || to === undefined) return false;
      const [low, high] = [place(row, from), place(row, to)];
      if (low === null || high === null) return false;
      return (low >= 0 && high <= 0) === (test.op === "between");
    };
  }
  if (!("value" in test)) return read.refuse();
  const { op, value: named } = test;
  const wanted = read.one(named);
  if (op === "=" || op === "!=")
    return (row) => wanted !== undefined && equals(row, wanted) === (op === "=");
  if (!ordered) return read.refuse();
  return (row) => {
    const at = wanted === undefined ? null : place(row, wanted);
    if (at === null) return false;
    return op === "<" ? at < 0 : op === "<=" ? at <= 0 : op === ">" ? at > 0 : at >= 0;
  };
}
