import type { ReportInput } from "@crm/core/definitions";
import type { FieldValue, RecordData } from "@crm/core/records";
import { storedInstant } from "@crm/core/records/activities";

export interface ReadyMadeReport {
  id: string;
  systemFolder: "outreach" | "meeting";
  input: ReportInput;
  /** Metrics people expect here that this application does not record. */
  untracked: readonly string[];
  /** A rule stored conditions cannot express, e.g. "from now on". */
  keep?: (record: RecordData, now: Date, timeZone: string) => boolean;
}

/** Names and descriptions are shown from the message catalog. */
const base = {
  description: "",
  criteria: null,
  aggregates: [],
  sort: null,
  folder: "",
  grouping: [],
} as const;
const timeOf = (record: RecordData, field: string, timeZone: string) => {
  const value = record.fields[field];
  return typeof value === "string" ? storedInstant(record, field, value, timeZone) : Number.NaN;
};
const pointsTo = (value: FieldValue | undefined, module: string) =>
  typeof value === "object" && value !== null && "module" in value && value.module === module;

/**
 * Sending is recorded per campaign ("Num Sent"). Tracking of single messages does not exist here,
 * so those metrics stay empty and the report says so.
 */
const MESSAGE_METRICS = [
  "Bounced",
  "Tracked",
  "Bounced Among Tracked",
  "Opened",
  "Clicked",
  "Replied",
  "Received",
] as const;
const outreach = (
  name: string,
  input: Partial<ReportInput>,
  extra: Partial<ReadyMadeReport> = {},
) => ({
  systemFolder: "outreach" as const,
  untracked: MESSAGE_METRICS,
  input: {
    ...base,
    name,
    module: "Campaigns",
    columns: ["Campaign_Name", "Num_sent"],
    aggregates: [{ field: "Num_sent", function: "sum" as const }],
    ...input,
  },
  ...extra,
});
const meeting = (
  name: string,
  input: Partial<ReportInput>,
  keep?: ReadyMadeReport["keep"],
): Omit<ReadyMadeReport, "id"> => ({
  systemFolder: "meeting",
  untracked: [],
  input: {
    ...base,
    name,
    module: "Events",
    columns: ["Event_Title", "Owner", "Start_DateTime", "End_DateTime", "Venue"],
    sort: { field: "Start_DateTime", direction: "asc" },
    ...input,
  },
  ...(keep ? { keep } : {}),
});

const REPORTS: readonly Omit<ReadyMadeReport, "id">[] = [
  outreach("Weekly outreach overview", {
    grouping: [{ field: "Start_Date", direction: "desc", unit: "week" }],
  }),
  outreach("Message engagement summary", {}),
  outreach("Follow-up coverage", { grouping: [{ field: "Status", direction: "asc" }] }),
  outreach("Team response overview", { grouping: [{ field: "Owner", direction: "asc" }] }),
  outreach("Outreach delivery summary", { grouping: [{ field: "Type", direction: "asc" }] }),
  outreach(
    "Message volume by week",
    {
      columns: ["Campaign_Name", "Start_Date", "Num_sent"],
      grouping: [{ field: "Start_Date", direction: "desc", unit: "week" }],
    },
    { untracked: ["Received"] },
  ),
  // Without recorded replies nobody can say which outreach went unanswered.
  outreach("Unanswered outreach", {}, { untracked: ["Replied"], keep: () => false }),
  meeting("Meeting attendance overview", {
    columns: ["Event_Title", "Owner", "Start_DateTime", "Participants", "Check_In_Status"],
  }),
  meeting(
    "Upcoming meeting summary",
    {},
    (record, now, timeZone) => timeOf(record, "Start_DateTime", timeZone) >= now.getTime(),
  ),
  meeting("Meeting coverage by region", {
    columns: ["Event_Title", "Owner", "Start_DateTime", "Check_In_City", "Venue"],
    grouping: [
      { field: "Check_In_Country", direction: "asc" },
      { field: "Check_In_State", direction: "asc" },
    ],
  }),
  meeting(
    "Completed meeting overview",
    { sort: { field: "End_DateTime", direction: "desc" } },
    (record, now, timeZone) => timeOf(record, "End_DateTime", timeZone) < now.getTime(),
  ),
  meeting(
    "Lead meeting summary",
    { columns: ["Event_Title", "Who_Id", "Owner", "Start_DateTime", "End_DateTime", "Venue"] },
    (record) => pointsTo(record.fields.Who_Id, "Leads") || pointsTo(record.fields.What_Id, "Leads"),
  ),
  meeting(
    "Account meeting summary",
    { columns: ["Event_Title", "What_Id", "Owner", "Start_DateTime", "End_DateTime", "Venue"] },
    (record) => pointsTo(record.fields.What_Id, "Accounts"),
  ),
];

export const READY_MADE_REPORTS: readonly ReadyMadeReport[] = REPORTS.map((report, index) => ({
  ...report,
  id: `sample-report-${index + 1}`,
}));

/** A copy keeps everything only when stored conditions can express the report. */
export const isCloneable = (report: ReadyMadeReport) =>
  !report.keep && report.untracked.length === 0;
