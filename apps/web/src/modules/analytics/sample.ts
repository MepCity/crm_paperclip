import type { DashboardComponent, DashboardMeasure } from "@crm/core/dashboards/types";
import type { ReportGroup } from "@crm/core/definitions";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { ComponentResult, DashboardPoint, MeasureInfo } from "./port";

/** What a sample calls people and records that are nobody's. */
export interface SampleNames {
  person(count: number): string;
  item(count: number): string;
}

const VALUES: Readonly<Record<string, readonly string[]>> = {
  Lead_Source: ["Advertisement", "Cold Call", "Trade Show", "Web Download"],
  Stage: ["Qualification", "Needs Analysis", "Value Proposition", "Negotiation/Review"],
  Industry: ["Large Enterprise", "Storage Equipment", "Data/Telecom OEM", "Government/Military"],
  Lead_Status: ["Attempted to Contact", "Contacted", "Contact in Future", "Not Contacted"],
  Call_Purpose: ["Prospecting", "Administrative", "Negotiation", "Demo"],
  Type: ["Conference", "Webinar", "Trade Show", "Email"],
};
const AMOUNTS = [46, 38, 31, 22] as const;
const MONTHS = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"] as const;

const field = (apiName: string, dataType: FieldDefinition["dataType"], module: string) =>
  ({
    apiName,
    label: apiName.replaceAll("_", " "),
    dataType,
    required: false,
    readOnly: true,
    unique: false,
    massUpdate: false,
    views: { view: true, create: false, edit: false, quickCreate: false },
    ...(VALUES[apiName]
      ? {
          picklist: VALUES[apiName].map((value) => ({ storedValue: value, displayValue: value })),
        }
      : {}),
    module,
  }) as unknown as FieldDefinition;
const isMoney = (measure: DashboardMeasure) => measure.function !== "count";
const measureOf = (measure: DashboardMeasure, module: string): MeasureInfo =>
  measure.function === "count"
    ? { function: "count", field: null }
    : { function: measure.function, field: field(measure.field, "currency", module) };

/** Numbers that show how a ready component looks; none of them comes from a record. */
export function sampleResult(
  component: DashboardComponent,
  names: SampleNames,
  currency: string,
): ComponentResult {
  const { id, type, module, measure } = component;
  const people = AMOUNTS.map((_, index) => names.person(index + 1));
  const common = {
    id,
    range: null,
    currency,
    ownerNames: Object.fromEntries(people.map((name, index) => [`p${index}`, name])),
  };
  if (component.pending) return { id, state: "unavailable", reason: "notYet" };
  const scale = isMoney(measure) ? 1000 : 1;
  const own = component.grouping;
  const groupOf = (group: ReportGroup) => {
    const name = group.field.split(".").at(-1) ?? group.field;
    const values: readonly { key: string; value: FieldValue }[] = group.unit
      ? MONTHS.map((key) => ({ key, value: key }))
      : name === "Owner"
        ? people.map((_, index) => ({ key: `p${index}`, value: `p${index}` }))
        : (VALUES[name] ?? AMOUNTS.map((_, index) => names.item(index + 1))).map((value) => ({
            key: value,
            value,
          }));
    const kind = group.unit
      ? "date"
      : name === "Owner"
        ? "ownerlookup"
        : VALUES[name]
          ? "picklist"
          : "text";
    return {
      grouping: { field: field(name, kind, module), unit: group.unit ?? null },
      values,
    };
  };
  const total = AMOUNTS.reduce((sum, value) => sum + value, 0);
  if (type === "conversion" && own && component.conversion) {
    const { grouping, values } = groupOf(own);
    const { first, stages } = component.conversion;
    const parts = [1, 0.5, 0.25, 0.12, 0.06].slice(0, stages.length + 1);
    const rows = values.map(({ key, value }, index) => ({
      key,
      value,
      counts: parts.map((part) => Math.round((AMOUNTS[index] ?? 0) * part)),
    }));
    return {
      ...common,
      state: "conversion",
      module,
      grouping,
      stages: [first, ...stages.map(({ name }) => name)],
      rows,
      totals: parts.map((_, at) => rows.reduce((sum, row) => sum + (row.counts[at] ?? 0), 0)),
    };
  }
  if (component.breakdown && own) {
    const rows = groupOf(own);
    const columns = groupOf(component.breakdown);
    const cell = (row: number, column: number) =>
      Math.round(((AMOUNTS[row] ?? 0) * (4 - ((row + column) % 4))) / 4) * scale;
    return {
      ...common,
      state: "cohort",
      module,
      measure: measureOf(measure, module),
      grouping: rows.grouping,
      breakdown: columns.grouping,
      elapsed: null,
      columns: columns.values,
      rows: rows.values.map(({ key, value }, row) => ({
        key,
        value,
        count: 1,
        amount: columns.values.reduce((sum, _, column) => sum + cell(row, column), 0),
        cells: columns.values.map((column, at) => ({
          key: column.key,
          count: 1,
          amount: cell(row, at),
        })),
      })),
      totals: null,
      hiddenColumns: 0,
      rest: null,
      count: total,
      amount: total,
    };
  }
  if (type === "monitor")
    return {
      ...common,
      state: "monitor",
      months: MONTHS.slice(0, 3),
      lines: component.rows.map((row, index) => ({
        title: row.title,
        module: row.module,
        measure: measureOf(row.measure, row.module),
        amounts: [3, 2, 4].map((part) => part * (6 - index) * (isMoney(row.measure) ? 1000 : 1)),
        hidden: false,
      })),
    };
  const single = !own;
  const grouped = own && groupOf(own);
  const points: DashboardPoint[] = (grouped?.values ?? []).map(({ key, value }, index) => ({
    key,
    value,
    count: AMOUNTS[index] ?? 0,
    amount: (AMOUNTS[index] ?? 0) * scale,
  }));
  const amount = single ? (component.target ? component.target * 0.6 : 46 * scale) : total * scale;
  return {
    ...common,
    state: "ready",
    module,
    measure: measureOf(measure, module),
    grouping: grouped?.grouping ?? null,
    points,
    rest: null,
    count: total,
    amount,
    ...(component.compare && grouped
      ? {
          before: points.map((point, index) =>
            Math.round((point.amount ?? 0) * (index % 2 ? 1.25 : 0.8)),
          ),
        }
      : {}),
    previous: component.compare
      ? {
          range: { from: MONTHS[0], to: MONTHS[1] },
          amount: Math.round(amount * 0.8),
          count: total,
        }
      : null,
  };
}
