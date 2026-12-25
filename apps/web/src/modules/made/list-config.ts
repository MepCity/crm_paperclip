import { MADE_NAME_FIELD, type MadeModuleName } from "@crm/core/records/made-modules";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const madeListConfig = (module: MadeModuleName) =>
  ({
    module,
    linkField: MADE_NAME_FIELD,
    linkFieldLabel: MADE_NAME_FIELD,
    sortFieldLabels: [
      "Created Time",
      "Email",
      "Last Activity Time",
      "Modified Time",
      "Name",
      "Owner",
      "Secondary Email",
    ],
  }) satisfies ListQueryConfig;
