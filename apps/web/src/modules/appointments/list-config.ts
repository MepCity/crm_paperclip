import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const appointmentsListConfig = {
  module: "Appointments__s",
  linkField: "Appointment_Name",
  linkFieldLabel: english.metadata.fields.Appointment_Name,
  sortFieldLabels: [
    "Appointment Name",
    "Created Time",
    "End Time",
    "Member",
    "Modified Time",
    "Start Time",
  ],
} as const satisfies ListQueryConfig;
