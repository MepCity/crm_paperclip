import { zonedDay } from "../format";
import type { Criteria, FieldDefinition, RecordData } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { homeAmount } from "../records/currencies";
import { type KpiInput, kpiMeasure, type Span } from "./model";

/** What one person collected on one day: the plain sum and the decimals of its finest value. */
interface Part {
  sum: number;
  places: number;
}
/** Points by user and day, so any period adds up a few days instead of all records. */
export type Tally = ReadonlyMap<string, ReadonlyMap<string, Part>>;

const decimals = (value: number) => {
  const text = String(value);
  return text.includes("e") ? 10 : Math.min(text.split(".")[1]?.length ?? 0, 10);
};

/** A number as a report reads it. */
function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^-?\d{1,15}$/.test(value)) return Number(value);
  return null;
}
function dayOf(value: unknown, timeZone: string): string | null {
  if (typeof value !== "string" || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? zonedDay(time, timeZone) : null;
}
function userOf(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : null;
}

/** Fields a measure cannot do without; each of them would tell something if it were hidden. */
export const kpiFields = (kpi: Omit<KpiInput, "name">): string[] => [
  ...new Set([
    kpi.timeField,
    kpi.recipient,
    ...(kpi.points.kind === "field" ? [kpi.points.field] : []),
    ...criteriaRows(kpi.criteria as Criteria | null).map((row) => row.field),
  ]),
];

/** Adds up the records that meet the conditions already. */
export function tallyOf(
  records: readonly RecordData[],
  kpi: KpiInput,
  fields: readonly FieldDefinition[],
  timeZone: string,
): Tally {
  const money = kpiMeasure(kpi.points, fields) === "money";
  const found = new Map<string, Map<string, Part>>();
  for (const { fields: values } of records) {
    const user = userOf(values[kpi.recipient]);
    const day = dayOf(values[kpi.timeField], timeZone);
    if (!user || !day) continue;
    const plain =
      kpi.points.kind === "fixed" ? kpi.points.value : numberOf(values[kpi.points.field]);
    if (plain === null) continue;
    const value = money ? homeAmount(values, plain) : plain;
    const days = found.get(user) ?? new Map<string, Part>();
    found.set(user, days);
    const part = days.get(day);
    if (part) {
      part.sum += value;
      part.places = Math.max(part.places, decimals(value));
    } else days.set(day, { sum: value, places: decimals(value) });
  }
  return found;
}

/** The sum of some people over a period, rounded like a report: to the finest value in it. */
export function pointsOf(tally: Tally, users: Iterable<string>, span: Span): number {
  let sum = 0;
  let places = 0;
  for (const user of users)
    for (const [day, part] of tally.get(user) ?? [])
      if (day >= span.from && day <= span.to) {
        sum += part.sum;
        places = Math.max(places, part.places);
      }
  return Number(sum.toFixed(places));
}

/** A plain sum of rounded numbers without the dust of binary fractions. */
export const addUp = (values: readonly number[]): number =>
  Number(
    values
      .reduce((a, b) => a + b, 0)
      .toFixed(values.reduce((most, value) => Math.max(most, decimals(value)), 0)),
  );
