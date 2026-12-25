import type {
  DashboardComponent,
  DashboardElapsed,
  DashboardMeasure,
  DashboardQuery,
} from "@crm/core/dashboards";
import type { StoredDateUnit } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import { zonedDay } from "@crm/core/format";
import { isClosed } from "@crm/core/masking/model";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import type { ReportSource } from "@/modules/reports/record-port";

export const allOf = (...parts: (Criteria | null | undefined)[]): Criteria | null => {
  const present = parts.filter((part) => part !== null && part !== undefined);
  return present.length > 1 ? { groupOperator: "and", group: present } : (present[0] ?? null);
};

/** Narrows every number of a component by what the viewer chose on the dashboard. */
export function withCriteria(
  component: DashboardComponent,
  extra: Criteria | null,
): DashboardComponent {
  if (!extra) return component;
  const narrowed = <T extends { criteria: Criteria | null }>(query: T): T => ({
    ...query,
    criteria: allOf(query.criteria, extra),
  });
  return {
    ...narrowed(component),
    rows: component.rows.map(narrowed),
    ...(component.ratio ? { ratio: narrowed(component.ratio) } : {}),
    ...(component.against ? { against: narrowed(component.against) } : {}),
    ...(component.metrics ? { metrics: component.metrics.map(narrowed) } : {}),
  };
}

/** Every set of records a component reads. */
export const queriesOf = (
  item: DashboardComponent,
): Pick<DashboardQuery, "module" | "measure">[] => [
  item,
  ...item.rows,
  ...(item.ratio ? [item.ratio] : []),
  ...[item.against, ...(item.metrics ?? [])].flatMap((metric) =>
    metric ? [{ module: item.module, measure: metric.measure }] : [],
  ),
];

/** Components of one dashboard often read the same records: each set is read once. */
export function sharedSource(
  service: ReportSource,
  components: readonly DashboardComponent[],
): ReportSource {
  const fields = new Map<string, Set<string>>();
  const need = (module: string, names: readonly (string | undefined)[]) => {
    const known = fields.get(module) ?? new Set<string>();
    fields.set(module, known);
    for (const name of names) if (name) known.add(name);
  };
  const measured = (measure: DashboardMeasure | undefined) =>
    measure && measure.function !== "count" ? measure.field : undefined;
  for (const item of components) {
    for (const query of queriesOf(item)) need(query.module, [measured(query.measure)]);
    need(item.module, [
      item.grouping?.field,
      item.breakdown?.field,
      item.split?.field,
      measured(item.second),
      measured(item.size),
      item.elapsed?.from,
      item.elapsed?.to,
    ]);
  }
  const reads = new Map<string, Promise<readonly RecordData[]>>();
  const modules = new Map<string, ReturnType<ReportSource["getModule"]>>();
  const getModule = (module: string) => {
    const read = modules.get(module) ?? withoutMasked(service, module);
    modules.set(module, read);
    return read;
  };
  return {
    getModule,
    getHomeCurrency: () => service.getHomeCurrency(),
    readAll(module, query) {
      // Fields no component is known to need, such as the links of a report's related modules.
      const extra = query.fields.filter((name) => !fields.get(module)?.has(name)).sort();
      const key = JSON.stringify([module, query.viewId, query.filters, query.limit, extra]);
      const read =
        reads.get(key) ??
        getModule(module).then((metadata) => {
          const wanted = new Set([...(fields.get(module) ?? []), ...query.fields, "All_day"]);
          return service.readAll(module, {
            ...query,
            fields: metadata.fields.map((f) => f.apiName).filter((name) => wanted.has(name)),
          });
        });
      reads.set(key, read);
      return read;
    },
  };
}

/** A module without the fields this person only sees a mask of: nothing counts or groups by them. */
const withoutMasked = async (service: Pick<ReportSource, "getModule">, module: string) => {
  const metadata = await service.getModule(module);
  return { ...metadata, fields: metadata.fields.filter((field) => !isClosed(field)) };
};

/** A field that exists only while a component is computed, worked out from stored ones. */
export interface DerivedField {
  definition: FieldDefinition;
  needs: readonly string[];
  value(record: RecordData): FieldValue;
}
/**
 * The same records with derived fields, so that grouping, totals and permissions stay those of
 * the report engine. Without one of the fields it needs, a derived field does not exist either.
 */
export function withDerived(
  source: ReportSource,
  module: string,
  derived: readonly DerivedField[],
  /** Rows made of one record; by default the record itself. */
  rowsOf: (record: RecordData) => readonly RecordData[] = (record) => [record],
): ReportSource {
  const names = new Set(derived.map((item) => item.definition.apiName));
  return {
    getHomeCurrency: () => source.getHomeCurrency(),
    async getModule(name) {
      const metadata = await source.getModule(name);
      if (name !== module) return metadata;
      const visible = new Set(metadata.fields.map((field) => field.apiName));
      return {
        ...metadata,
        fields: [
          ...metadata.fields,
          ...derived
            .filter((item) => item.needs.every((need) => visible.has(need)))
            .map((item) => item.definition),
        ],
      };
    },
    async readAll(name, query) {
      if (name !== module) return source.readAll(name, query);
      const used = derived.filter((item) => query.fields.includes(item.definition.apiName));
      const fields = new Set([
        ...query.fields.filter((field) => !names.has(field)),
        ...used.flatMap((item) => item.needs),
      ]);
      const records = await source.readAll(name, { ...query, fields: [...fields] });
      return records.flatMap(rowsOf).map((record) => ({
        ...record,
        fields: {
          ...record.fields,
          ...Object.fromEntries(
            used.map((item) => [item.definition.apiName, item.value(record)] as const),
          ),
        },
      }));
    },
  };
}
export const derivedDefinition = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
  more: Partial<FieldDefinition> = {},
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
  ...more,
});

export const CATEGORY_FIELD = "Category__group";
const categoryKey = (index: number) => `category:${index}`;
/** Merges the chosen values of a grouping; values in no category stay on their own. */
export function categoryField(
  field: FieldDefinition,
  categories: NonNullable<DashboardComponent["categories"]>,
): DerivedField {
  const byValue = new Map(
    categories.flatMap((category, index) =>
      "values" in category
        ? category.values.map((value) => [value, categoryKey(index)] as const)
        : [],
    ),
  );
  const options = categories.map(({ name }, index) => ({
    storedValue: categoryKey(index),
    displayValue: name,
  }));
  return {
    definition: {
      ...field,
      apiName: CATEGORY_FIELD,
      dataType: "picklist",
      picklist: [...options, ...(field.picklist ?? [])],
    },
    needs: [field.apiName],
    value(record) {
      const value = record.fields[field.apiName] ?? null;
      if (value === null || value === "") return null;
      if (!isReportNumber(field)) return byValue.get(String(value)) ?? value;
      const number = Number(value);
      const index = categories.findIndex(
        (category) =>
          !("values" in category) &&
          (category.from === null || number >= category.from) &&
          (category.to === null || number < category.to),
      );
      return index < 0 ? String(value) : categoryKey(index);
    },
  };
}

const lastDayOfMonth = (day: string) =>
  new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
/** 1: within the first day, week, … after the start. Null: it ended before it started. */
export function elapsedPeriod(from: string, to: string, unit: StoredDateUnit): number | null {
  if (to < from) return null;
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  if (unit === "day") return days + 1;
  if (unit === "week") return Math.floor(days / 7) + 1;
  const [y1 = 0, m1 = 0, d1 = 0] = from.split("-").map(Number);
  const [y2 = 0, m2 = 0, d2 = 0] = to.split("-").map(Number);
  // A month from the 31st is over on the last day of a shorter month.
  const short = d2 < d1 && d2 !== lastDayOfMonth(to) ? 1 : 0;
  const months = (y2 - y1) * 12 + m2 - m1 - short;
  return Math.floor(months / { month: 1, quarter: 3, year: 12 }[unit]) + 1;
}

export const ELAPSED_FIELD = "Cohort_Duration__group";
export function elapsedField(elapsed: DashboardElapsed, timeZone: string): DerivedField {
  const dayOf = (value: FieldValue | undefined) => {
    if (typeof value !== "string" || !value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const time = Date.parse(value);
    return Number.isFinite(time) ? zonedDay(time, timeZone) : null;
  };
  return {
    definition: derivedDefinition(ELAPSED_FIELD, "Cohort Duration", "integer"),
    needs: [elapsed.from, elapsed.to],
    value({ fields }) {
      const from = dayOf(fields[elapsed.from]);
      const to = dayOf(fields[elapsed.to]);
      const period = from && to ? elapsedPeriod(from, to, elapsed.unit) : null;
      return period !== null && period >= elapsed.first && period <= elapsed.last ? period : null;
    },
  };
}

export const ROLE_FIELD = "Owner_Role__group";
export const roleField = (roles: ReadonlyMap<string, string>): DerivedField => ({
  definition: derivedDefinition(ROLE_FIELD, "Role", "text"),
  needs: ["Owner"],
  value: ({ fields }) => roles.get(String(fields.Owner ?? "")) ?? null,
});
