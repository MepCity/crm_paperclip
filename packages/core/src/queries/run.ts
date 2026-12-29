import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { isAllDayValue } from "../records/activities";
import type {
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  RecordData,
  RecordScanner,
  RecordService,
} from "../records/contract";
import { AmountSum, Decimal } from "../records/decimal";
import { turnTaker } from "../turns";
import { QUERY_LIMITS, QueryError } from "./language";
import {
  comparePlain,
  heldValue,
  type Plan,
  type PlannedColumn,
  type PlannedField,
  plainValue,
  planQuery,
  type QueryParams,
  type Row,
} from "./plan";

/** The record service of the person the query runs for: their rights decide every row and field. */
export type QueryRecords = Pick<RecordService, "getModule"> & RecordScanner;

export interface QueryColumn {
  key: string;
  /** How a page shows the value: the field itself, or a plain number for a count. */
  field: FieldDefinition | null;
}
export interface QueryResult {
  columns: QueryColumn[];
  rows: FieldValue[][];
  /** Whether more rows fit the query than were asked for. */
  more: boolean;
}

const TOO_MANY: Record<string, string> = {
  text: "characters",
  fields: "fields",
  relations: "related modules",
  criteria: "conditions",
  values: "values in one list",
  orderBy: "fields to sort by",
  groupBy: "fields to group by",
  aggregates: "calculations",
  depth: "nested brackets",
};
function sentence({ problem, found, max }: QueryError): string {
  switch (problem) {
    case "queryUnexpected":
      return `"${found}" is not expected here.`;
    case "queryEnd":
      return "The query ends too early.";
    case "queryText":
      return "The text has no closing quotation mark.";
    case "queryTooMany":
      return `At most ${max} ${TOO_MANY[found]} are allowed.`;
    case "queryModule":
      return `There is no module "${found}".`;
    case "queryField":
      return `There is no field "${found}".`;
    case "queryFieldKind":
      return `The field "${found}" cannot be used in a query.`;
    case "queryCompare":
      return `This comparison does not fit the field: ${found}`;
    case "queryValue":
      return `This value does not fit the field. ${found}`.trim();
    case "queryGroup":
      return `"${found}" needs GROUP BY or a calculation such as SUM.`;
    case "queryAggregate":
      return `This calculation does not fit the field: ${found}`;
    case "queryRange":
      return `The number after ${found} is ${max} at most.`;
    case "queryParam":
      return `The value of "${found}" is missing.`;
  }
}

/** A refusal people and code can read, with the place in the text. */
async function readable<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    const { problem, line, column, found, max } = error;
    throw new ValidationError(
      {},
      errorText(problem, `${sentence(error)} (line ${line}, column ${column})`, {
        found: found.length > 80 ? `${found.slice(0, 80)}…` : found,
        max,
        line,
        column,
      }),
    );
  }
}

const plan = (
  records: QueryRecords,
  text: string,
  rest: { params?: QueryParams; timeZone: string; checkOnly?: boolean },
) =>
  planQuery(text, {
    ...rest,
    async getModule(module: ModuleApiName) {
      try {
        return await records.getModule(module);
      } catch (error) {
        if (error instanceof NotFoundError || error instanceof ForbiddenError) return null;
        throw error;
      }
    },
  });

/** Whether a text can be answered at all; the values it asks for may be missing. */
export async function checkQuery(
  records: QueryRecords,
  text: string,
  timeZone: string,
): Promise<void> {
  await readable(plan(records, text, { timeZone, checkOnly: true }));
}

/** Few at a time: each looks at every record of a module. The others wait their turn. */
const AT_ONCE = 2;
const WAITING = 50;
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) {
    if (waiting.length >= WAITING)
      throw new ConflictError(
        errorText("queryBusy", "Too many queries are running. Try again in a moment."),
      );
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    // The place goes straight to the next one, so `running` does not change.
    if (next) next();
    else running--;
  }
}

export interface RunOptions {
  params?: QueryParams;
  timeZone: string;
  milliseconds?: number;
}

/** Answers a query for the person of `records`. Other work of the process gets its turn between. */
export function runQuery(
  records: QueryRecords,
  text: string,
  { params = {}, timeZone, milliseconds = QUERY_LIMITS.milliseconds }: RunOptions,
): Promise<QueryResult> {
  return inTurn(async () => {
    const planned = await readable(plan(records, text, { params, timeZone }));
    const deadline = performance.now() + milliseconds;
    const turn = turnTaker();
    /** Called for every record: ends work that takes too long and lets others in. */
    const step = () => {
      if (performance.now() > deadline)
        throw new ValidationError(
          {},
          errorText(
            "queryTime",
            `The query took longer than ${milliseconds / 1000} seconds. Add conditions.`,
            { seconds: milliseconds / 1000 },
          ),
        );
      return turn();
    };
    const rows = await matchingRows(records, planned, step);
    const { limit, offset } = planned;
    if (planned.grouped) {
      const groups = await grouped(planned, rows, step);
      const ordered = await inOrder(
        groups,
        planned,
        (group, index) => group.order[index] ?? null,
        step,
      );
      return answer(
        planned,
        ordered.slice(offset, offset + limit).map(({ values }) => values),
        ordered.length > offset + limit,
      );
    }
    const ordered = planned.orderBy.length
      ? (
          await inOrder(
            rows.map((row) => ({
              row,
              order: planned.orderBy.map((item) => plainValue(row, item)),
            })),
            planned,
            ({ order }, index) => order[index] ?? null,
            step,
          )
        ).map(({ row }) => row)
      : rows;
    return answer(
      planned,
      ordered
        .slice(offset, offset + limit)
        .map((row) => planned.columns.map((item) => shown(row, item))),
      ordered.length > offset + limit,
    );
  });
}

type Step = () => Promise<void> | undefined;

/** Only what the query needs of a record, so that a large module fits in memory. */
const picked = (record: RecordData, names: ReadonlySet<string>): RecordData => {
  const fields: Record<string, FieldValue> = {};
  for (const name of names) {
    const value = record.fields[name];
    if (value !== undefined && value !== null) fields[name] = value;
  }
  return { id: record.id, fields };
};

async function matchingRows(records: QueryRecords, planned: Plan, step: Step): Promise<Row[]> {
  const { relations, fields, tests, limit, offset } = planned;
  const own = tests.filter(({ slot }) => slot === 0);
  const later = tests.filter(({ slot }) => slot > 0);
  // Records come by rising id: without another order the first ones are the answer.
  const enough =
    planned.grouped || planned.orderBy.length || later.length ? Infinity : offset + limit + 1;
  let rows: (RecordData | null)[][] = [];
  for (const record of await records.scan(planned.module)) {
    const wait = step();
    if (wait) await wait;
    if (!record) continue;
    const row = [record];
    if (!own.every(({ holds }) => holds(row))) continue;
    rows.push([picked(record, fields[0] as ReadonlySet<string>)]);
    if (rows.length >= enough) break;
  }
  for (const [index, { from, link, module }] of relations.entries()) {
    const slot = index + 1;
    const target = { slot: from, name: link };
    const ids = new Set<string>();
    for (const row of rows) {
      const id = refId(heldValue(row, target));
      if (id) ids.add(id);
    }
    const found = new Map<string, RecordData>();
    for (const record of ids.size ? await scanned(records, module, ids) : []) {
      if (record) found.set(record.id, picked(record, fields[slot] as ReadonlySet<string>));
      const wait = step();
      if (wait) await wait;
    }
    const tested = later.filter((test) => test.slot === slot);
    const kept: (RecordData | null)[][] = [];
    for (const row of rows) {
      row.push(found.get(refId(heldValue(row, target)) ?? "") ?? null);
      if (tested.every(({ holds }) => holds(row))) kept.push(row);
      const wait = step();
      if (wait) await wait;
    }
    rows = kept;
  }
  return rows;
}

const refId = (value: FieldValue): string | null =>
  typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
    ? value.id
    : null;

/** Records of a module this person may not open are absent, like single records they may not see. */
async function scanned(records: QueryRecords, module: string, ids: ReadonlySet<string>) {
  try {
    return await records.scan(module, { ids });
  } catch (error) {
    if (error instanceof ForbiddenError) return [];
    throw error;
  }
}

function shown(row: Row, item: PlannedField): FieldValue {
  const value = heldValue(row, item);
  const record = row[item.slot];
  return typeof value === "string" && record && isAllDayValue(record, item.name)
    ? value.slice(0, 10)
    : value;
}

interface Group {
  values: FieldValue[];
  order: (string | number | boolean | null)[];
}

async function grouped(planned: Plan, rows: readonly Row[], step: Step): Promise<Group[]> {
  const { columns, orderBy, groupBy } = planned;
  const calculated = [...columns, ...orderBy];
  const groups = new Map<string, { first: Row; totals: Total[] }>();
  const add = (key: string, row: Row) => {
    const group = groups.get(key) ?? { first: row, totals: calculated.map(() => newTotal()) };
    groups.set(key, group);
    calculated.forEach((item, index) => {
      if (item.aggregate) count(group.totals[index] as Total, item, row);
    });
  };
  for (const row of rows) {
    add(
      JSON.stringify(
        groupBy.map((item) => {
          const value = shown(row, item);
          return refId(value) ?? value;
        }),
      ),
      row,
    );
    const wait = step();
    if (wait) await wait;
  }
  // A calculation over nothing still has an answer: a count of 0.
  if (!groups.size && !groupBy.length)
    groups.set("", { first: [], totals: calculated.map(() => newTotal()) });
  return [...groups.values()].map(({ first, totals }) => ({
    values: columns.map((item, index) =>
      item.aggregate ? total(totals[index] as Total, item) : shown(first, item),
    ),
    order: orderBy.map((item, index) =>
      item.aggregate
        ? total(totals[columns.length + index] as Total, item)
        : plainValue(first, item),
    ),
  }));
}

interface Total {
  count: number;
  /** Made by the first number, for a sum or an average only. */
  sum: AmountSum | null;
  least: string | number | null;
  most: string | number | null;
}
const newTotal = (): Total => ({ count: 0, sum: null, least: null, most: null });
function count(into: Total, item: PlannedColumn, row: Row) {
  const value =
    item.kind === "number" || item.kind === "date" || item.kind === "datetime"
      ? plainValue(row, item)
      : heldValue(row, item);
  if (value === null || value === "" || (Array.isArray(value) && !value.length)) return;
  into.count++;
  if (typeof value === "number" && (item.aggregate === "SUM" || item.aggregate === "AVG")) {
    into.sum ??= new AmountSum();
    into.sum.add(value);
  }
  if (typeof value !== "number" && typeof value !== "string") return;
  if (into.least === null || value < into.least) into.least = value;
  if (into.most === null || value > into.most) into.most = value;
}
const PLACES = 9;
function total({ count: size, sum, least, most }: Total, { aggregate }: PlannedColumn) {
  if (aggregate === "COUNT") return size;
  if (!size) return null;
  if (aggregate === "SUM" || aggregate === "AVG")
    return (sum?.total() ?? Decimal.of(0)).dividedBy(aggregate === "AVG" ? size : 1, PLACES);
  return aggregate === "MIN" ? least : most;
}

/** A merge sort that gives way: sorting a large module in one go would hold every other request. */
async function inOrder<T>(
  items: readonly T[],
  { orderBy }: Plan,
  value: (item: T, index: number) => string | number | boolean | null,
  step: Step,
): Promise<T[]> {
  const compare = (a: T, b: T) => {
    for (const [index, { kind, descending }] of orderBy.entries()) {
      const [left, right] = [value(a, index), value(b, index)];
      // Empty values come last in both directions, as in every list.
      if (left === null || right === null) {
        if (left === right) continue;
        return left === null ? 1 : -1;
      }
      const order = comparePlain(kind, left, right);
      if (order) return descending ? -order : order;
    }
    return 0;
  };
  const RUN = 500;
  let runs: T[][] = [];
  for (let at = 0; at < items.length; at += RUN) {
    runs.push(items.slice(at, at + RUN).sort(compare));
    const wait = step();
    if (wait) await wait;
  }
  while (runs.length > 1) {
    const merged: T[][] = [];
    for (let at = 0; at < runs.length; at += 2) {
      const [left = [], right = []] = [runs[at], runs[at + 1]];
      const out: T[] = [];
      let [a, b] = [0, 0];
      while (a < left.length || b < right.length) {
        const takeLeft =
          b >= right.length || (a < left.length && compare(left[a] as T, right[b] as T) <= 0);
        out.push((takeLeft ? left[a++] : right[b++]) as T);
        if (out.length % 256 === 0) {
          const wait = step();
          if (wait) await wait;
        }
      }
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] ?? [];
}

function answer({ columns }: Plan, rows: FieldValue[][], more: boolean): QueryResult {
  let bytes = 0;
  for (const row of rows) {
    bytes += Buffer.byteLength(JSON.stringify(row));
    if (bytes > QUERY_LIMITS.answerBytes)
      throw new ValidationError(
        {},
        errorText("querySize", "The answer is too large. Ask for fewer rows or fields."),
      );
  }
  return {
    columns: columns.map(({ key, field, aggregate }) => ({
      key,
      field: aggregate === "COUNT" ? null : field,
    })),
    rows,
    more,
  };
}

/** The rows as code reads them: one object per row, by the names of the columns. */
export const queryRecords = ({ columns, rows }: QueryResult): Record<string, FieldValue>[] =>
  rows.map((row) => Object.fromEntries(columns.map(({ key }, index) => [key, row[index] ?? null])));
