import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const projectsListConfig = {
  module: "Projects",
  linkField: "Project_Name",
  linkFieldLabel: english.metadata.fields.Project_Name,
  sortFieldLabels: [
    "Created Time",
    "End Date",
    "Modified Time",
    "Progress (%)",
    "Project Name",
    "Project Owner",
    "Start Date",
    "Status",
  ],
} as const satisfies ListQueryConfig;
