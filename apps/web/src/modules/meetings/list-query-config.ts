import type { ListQueryConfig } from "@/lib/records/list-page-query";

/** Interim: Sort By contents were not opened; use field dictionary labels like Leads, Contacts, Accounts. */
export const MEETINGS_SORT_FIELD_LABELS = [
  "All day",
  "Check-In Address",
  "Check-In By",
  "Check-In City",
  "Check-In Comment",
  "Check-In Country",
  "Check-In State",
  "Check-In Sub-Locality",
  "Check-In Time",
  "Checked In Status",
  "Contact Name",
  "Created By",
  "Created Time",
  "Description",
  "From",
  "Host",
  "Last Activity Time",
  "Latitude",
  "Location",
  "Longitude",
  "Meeting Venue",
  "Modified By",
  "Modified Time",
  "Participants",
  "Participants Reminder",
  "Provider",
  "Record Id",
  "Related To",
  "Reminder",
  "Repeat",
  "Tag",
  "Title",
  "To",
  "Zip Code",
] as const;
/**
 * View type tiles drawn for Meetings (ML-05 – ML-09): List, Kanban, Chart, two horizontal bars
 * (Cards presentation). Timeline and Sheet are absent; the down chevron is rendered trailing.
 */
export const MEETINGS_PRESENTATIONS = ["table", "board", "chart", "split"] as const;

export const meetingsListQueryConfig = {
  module: "Events",
  linkField: "Event_Title",
  linkFieldLabel: "Title",
  sortFieldLabels: MEETINGS_SORT_FIELD_LABELS,
  allDayField: "All_day",
  presentations: MEETINGS_PRESENTATIONS,
} satisfies ListQueryConfig;
