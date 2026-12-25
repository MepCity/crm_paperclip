import type { ListQueryConfig } from "@/lib/records/list-page-query";

/** Interim: Sort By contents were not opened; use field dictionary labels like Leads, Contacts, Accounts. */
export const CALLS_SORT_FIELD_LABELS = [
  "CTI Entry",
  "Call Agenda",
  "Call Duration",
  "Call Duration (in seconds)",
  "Call Owner",
  "Call Purpose",
  "Call Result",
  "Call Start Time",
  "Call Type",
  "Caller ID",
  "Contact Name",
  "Created By",
  "Created Time",
  "Description",
  "Dialled Number",
  "Last Activity Time",
  "Modified By",
  "Modified Time",
  "Outgoing Call Status",
  "Record Id",
  "Related To",
  "Reminder",
  "Scheduled in CRM",
  "Subject",
  "Tag",
  "Voice Recording",
] as const;
/**
 * View type tiles drawn for Calls (CL-05 – CL-09): List, Kanban, Chart, two horizontal bars
 * (Cards presentation). Timeline and Sheet are absent; the down chevron is rendered trailing.
 */
export const CALLS_PRESENTATIONS = ["table", "board", "chart", "split"] as const;

export const callsListQueryConfig = {
  module: "Calls",
  linkField: "Subject",
  linkFieldLabel: "Subject",
  sortFieldLabels: CALLS_SORT_FIELD_LABELS,
  presentations: CALLS_PRESENTATIONS,
} satisfies ListQueryConfig;
