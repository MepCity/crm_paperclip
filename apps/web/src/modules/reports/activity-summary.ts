import { zonedDay } from "@crm/core/format";
import type { FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { storedInstant } from "@crm/core/records/activities";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { computeReport } from "./engine";
import type { ReportResult } from "./port";
import type { ReadyMadeReport } from "./ready-made";
import type { ReportRunOptions, ReportSource } from "./record-port";

export type ActivityMetric =
  | "Dialled"
  | "Received Calls"
  | "Attended"
  | "Missed"
  | "Total Call Duration"
  | "Events"
  | "Event Duration"
  | "Check-Ins"
  | "Tasks Completed";
export interface ActivitySummary {
  /** One row for each day and person, else one for each person. */
  byDay: boolean;
  metrics: readonly ActivityMetric[];
}

const DATE = "Date";
const USER = "User";
const MODULE_OF: Record<ActivityMetric, "Calls" | "Events" | "Tasks"> = {
  Dialled: "Calls",
  "Received Calls": "Calls",
  Attended: "Calls",
  Missed: "Calls",
  "Total Call Duration": "Calls",
  Events: "Events",
  "Event Duration": "Events",
  "Check-Ins": "Events",
  "Tasks Completed": "Tasks",
};
const FIELDS = {
  Calls: [
    "Owner",
    "Call_Type",
    "Call_Start_Time",
    "Call_Duration_in_seconds",
    "Outgoing_Call_Status",
  ],
  Events: ["Owner", "Start_DateTime", "End_DateTime", "Check_In_Time", "Check_In_By"],
  Tasks: ["Owner", "Status", "Closed_Time"],
} as const;
/** An outgoing call in one of these states has not been made. */
const NOT_MADE = ["Scheduled", "Overdue", "Cancelled"];

/** Columns of a summary are no fields of a module; the screens name them like the metrics. */
const METRIC = "metric:";
export const metricOf = (field: Pick<FieldDefinition, "apiName">): string | null =>
  field.apiName.startsWith(METRIC) ? field.apiName.slice(METRIC.length) : null;

const personOf = (value: FieldValue | undefined): string | null =>
  typeof value === "string"
    ? value || null
    : typeof value === "object" && value !== null && "id" in value
      ? String(value.id)
      : null;

/**
 * Calls, meetings, check-ins and tasks counted by day and person. Every module is read as the
 * person who asks; a module or field that is closed to them leaves its columns out, with a note.
 */
export async function runActivitySummary(
  service: ReportSource,
  report: Pick<ReadyMadeReport, "input" | "untracked"> & { activities: ActivitySummary },
  options: ReportRunOptions = {},
): Promise<ReportResult> {
  const { activities, input, untracked } = report;
  const now = options.now?.() ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_FORMAT.timeZone;
  const modules = [...new Set(activities.metrics.map((metric) => MODULE_OF[metric]))];
  const owner = (await service.getModule(input.module)).fields.find((f) => f.apiName === "Owner");
  const open = new Map<string, readonly RecordData[]>();
  if (owner)
    await Promise.all(
      modules.map(async (module) => {
        if (options.canViewModule?.(module) === false) return;
        const readable = new Set(
          (await service.getModule(module)).fields.flatMap(({ apiName, masked }) =>
            masked ? [] : [apiName],
          ),
        );
        if (!FIELDS[module].every((name) => readable.has(name))) return;
        const fields = [...FIELDS[module], ...(readable.has("All_day") ? ["All_day"] : [])];
        open.set(module, await service.readAll(module, { fields }));
      }),
    );
  const metrics = activities.metrics.filter((metric) => open.has(MODULE_OF[metric]));

  const rows = new Map<string, { day: string; person: string; sums: Map<string, number> }>();
  const time = (record: RecordData, field: string) => {
    const value = record.fields[field];
    return typeof value === "string" ? storedInstant(record, field, value, timeZone) : Number.NaN;
  };
  const add = (
    record: RecordData,
    when: string,
    metric: ActivityMetric,
    amount = 1,
    by = "Owner",
  ) => {
    const at = time(record, when);
    const person = personOf(record.fields[by]);
    if (!metrics.includes(metric) || !person || (activities.byDay && !Number.isFinite(at))) return;
    const day = activities.byDay ? zonedDay(at, timeZone) : "";
    const key = `${day} ${person}`;
    const row = rows.get(key) ?? { day, person, sums: new Map() };
    row.sums.set(metric, (row.sums.get(metric) ?? 0) + amount);
    rows.set(key, row);
  };
  for (const call of open.get("Calls") ?? []) {
    const { Call_Type: type, Outgoing_Call_Status: state } = call.fields;
    if (type === "Missed") add(call, "Call_Start_Time", "Missed");
    else if (type === "Inbound" || !NOT_MADE.includes(String(state))) {
      add(call, "Call_Start_Time", type === "Inbound" ? "Received Calls" : "Dialled");
      add(call, "Call_Start_Time", "Attended");
      const seconds = Number(call.fields.Call_Duration_in_seconds ?? 0);
      if (seconds > 0) add(call, "Call_Start_Time", "Total Call Duration", seconds / 60);
    }
  }
  for (const event of open.get("Events") ?? []) {
    add(event, "Start_DateTime", "Events");
    const minutes = (time(event, "End_DateTime") - time(event, "Start_DateTime")) / 60_000;
    if (minutes > 0) add(event, "Start_DateTime", "Event Duration", minutes);
    if (event.fields.Check_In_Time) add(event, "Check_In_Time", "Check-Ins", 1, "Check_In_By");
  }
  for (const task of open.get("Tasks") ?? [])
    if (task.fields.Status === "Completed") add(task, "Closed_Time", "Tasks Completed");

  const made = (name: string, dataType: "date" | "integer" | "double" | "ownerlookup") =>
    ({
      ...(owner as FieldDefinition),
      apiName: METRIC + name,
      label: name,
      dataType,
    }) satisfies FieldDefinition;
  const user = made(USER, "ownerlookup");
  const numbers = metrics.map((metric) =>
    made(metric, metric.endsWith("Duration") ? "double" : "integer"),
  );
  const grouping =
    owner && activities.byDay
      ? [{ field: made(DATE, "date"), unit: null, direction: "desc" as const }]
      : [];
  const aggregates = numbers.map((field) => ({ field, function: "sum" as const }));
  const ownerNames = Object.fromEntries(options.ownerNames ?? []);
  const { records, groups, totals } = computeReport({
    records: [...rows.values()].map(({ day, person, sums }) => ({
      id: `${day} ${person}`,
      fields: {
        [METRIC + DATE]: day,
        [METRIC + USER]: person,
        ...Object.fromEntries(
          metrics.map((metric) => [METRIC + metric, Number((sums.get(metric) ?? 0).toFixed(1))]),
        ),
      },
    })),
    grouping,
    aggregates,
    sort: { field: user, direction: "asc" },
    ownerNames,
    timeZone,
  });
  const fields = owner ? [user, ...numbers] : [];
  return {
    id: "",
    name: input.name,
    description: input.description,
    module: input.module,
    relations: [],
    systemReport: true,
    fixed: true,
    columns: [
      ...fields.map((field) => ({ label: field.label, field })),
      ...untracked.map((label) => ({ label, field: null })),
    ],
    grouping: grouping.map(({ field, unit }) => ({ field, unit })),
    aggregates,
    rows: records.slice(0, options.limit).map(({ id, fields: values }) => ({
      id,
      values: [
        ...fields.map(({ apiName }) => values[apiName] ?? null),
        ...untracked.map(() => null),
      ],
    })),
    rowCount: records.length,
    groups,
    totals,
    ownerNames,
    currency: null,
    timeZone,
    notes: [
      ...(untracked.length ? (["untracked"] as const) : []),
      ...(metrics.length < activities.metrics.length ? (["hiddenFields"] as const) : []),
    ],
    chart: null,
    updatedAt: now.toISOString(),
  };
}
