import type { RelatedFilterModule } from "@crm/core/records";
import {
  relatedFilterRelations,
  relatedFilterRows,
} from "@crm/core/records/related-module-filters";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import { english } from "@/i18n/catalogs";

/**
 * Child fields a condition can use, where the reference CRM shows the list. Any other relation
 * offers every field of the child that has a filter editor.
 */
const OBSERVED_FIELDS: Partial<Record<RelatedFilterModule, readonly string[]>> = {
  Calls: [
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
  Meetings: [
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
    "Provider",
    "Tag",
    "Title",
    "To",
    "Zip Code",
  ],
  Notes: ["Created By", "Created Time", "Modified By", "Modified Time", "Note Owner", "Note Title"],
  Tasks: [
    "Closed Time",
    "Created By",
    "Created Time",
    "Due Date",
    "Last Activity Time",
    "Modified By",
    "Modified Time",
    "Priority",
    "Status",
    "Subject",
    "Tag",
    "Task Owner",
  ],
};

/**
 * "Filter By Related Modules" of one module, from the shared relation definition the record
 * service evaluates. Emails waits for mail; a relation the records do not have stays disabled.
 */
export function relatedModuleGroup(parentModule: string): FilterGroup {
  const parentLabel = (english.metadata.modules as Record<string, { plural: string }>)[parentModule]
    ?.plural;
  return {
    id: "related",
    label: english.records.filter.byRelated,
    items: (relatedFilterRows[parentModule] ?? []).map(({ label, relation }, index) => {
      const fieldLabels =
        relation && OBSERVED_FIELDS[relation === "Invited_Meetings" ? "Meetings" : relation];
      return {
        id: `related-${index}`,
        label,
        ...(relation
          ? {
              relatedModule: {
                module: relation,
                fieldModule: relatedFilterRelations[relation].module,
                parentLabel: parentLabel ?? parentModule,
                ...(fieldLabels ? { fieldLabels } : {}),
              },
            }
          : label === "Emails"
            ? { laterModule: "M10" as const }
            : { disabled: true }),
      };
    }),
  };
}
