import type { RelatedFilterModule } from "@crm/core/records";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import { english } from "@/i18n/catalogs";

/** The related modules whose conditions the record service can evaluate, with their child fields. */
const CHILD_FILTERS: Readonly<
  Record<
    string,
    { module: RelatedFilterModule; fieldModule: string; fieldLabels: readonly string[] }
  >
> = {
  Calls: {
    module: "Calls",
    fieldModule: "Calls",
    fieldLabels: [
      "Call Agenda",
      "Call Duration",
      "Call Duration (in seconds)",
      "Call Owner",
      "Call Purpose",
      "Call Result",
      "Call Start Time",
      "Call Type",
      "Caller ID",
      "Created By",
      "Created Time",
      "Dialled Number",
      "Last Activity Time",
      "Modified By",
      "Modified Time",
      "Outgoing Call Status",
      "Scheduled in CRM",
      "Subject",
      "Tag",
    ],
  },
  Meetings: {
    module: "Meetings",
    fieldModule: "Events",
    fieldLabels: [
      "All day",
      "Check-In Address",
      "Check-In By",
      "Check-In City",
      "Check-In Country",
      "Check-In State",
      "Check-In Sub-Locality",
      "Check-In Time",
      "Checked In Status",
      "Created By",
      "Created Time",
      "From",
      "Host",
      "Last Activity Time",
      "Location",
      "Meeting Venue",
      "Modified By",
      "Modified Time",
      "Participants",
      "Remind At",
      "Repeat",
      "Tag",
      "Title",
      "To",
    ],
  },
  Notes: {
    module: "Notes",
    fieldModule: "Notes",
    fieldLabels: [
      "Created By",
      "Created Time",
      "Modified By",
      "Modified Time",
      "Note Content",
      "Note Owner",
      "Note Title",
    ],
  },
  Tasks: {
    module: "Tasks",
    fieldModule: "Tasks",
    fieldLabels: [
      "Closed Time",
      "Created By",
      "Created Time",
      "Description",
      "Due Date",
      "Last Activity Time",
      "Modified By",
      "Modified Time",
      "Priority",
      "Remind At",
      "Repeat",
      "Status",
      "Subject",
      "Tag",
      "Task Owner",
    ],
  },
};

/**
 * "Filter By Related Modules" in the given order. Calls, Meetings, Notes and Tasks take conditions;
 * Emails waits for mail; the other relations are listed and not filterable yet.
 */
export function relatedModuleGroup(parentLabel: string, labels: readonly string[]): FilterGroup {
  return {
    id: "related",
    label: english.records.filter.byRelated,
    items: labels.map((label, index) => {
      const child = CHILD_FILTERS[label];
      return {
        id: `related-${index}`,
        label,
        ...(child
          ? { relatedModule: { ...child, parentLabel } }
          : label === "Emails"
            ? { laterModule: "M10" as const }
            : { disabled: true }),
      };
    }),
  };
}
