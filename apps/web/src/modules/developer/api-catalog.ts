import { operations } from "@/lib/api/wire/operations";

/** Calls the page names, in its order. `api-catalog.test.ts` holds them against the route files. */
const RECORDS = [
  "bulk",
  "count",
  "summarize",
  "search",
  "record",
  "create",
  "update",
  "updateSeveral",
  "upsert",
  "delete",
  "massUpdate",
  "massDelete",
  "changeOwner",
  "convertLead",
  "duplicateGroups",
  "merge",
  "module",
  "fields",
  "layouts",
  "views",
  "view",
  "users",
  "currencies",
  "taxes",
] as const satisfies readonly (keyof typeof operations)[];

const VARIABLES = "/crm/v2.2/settings/variables";
const WEBFORMS = "/crm/v2.1/settings/webforms";
const DEVELOPER = [
  { id: "webforms", method: "GET", path: WEBFORMS },
  { id: "createWebform", method: "POST", path: WEBFORMS },
  { id: "webformFields", method: "GET", path: `${WEBFORMS}/eligible_fields` },
  { id: "webformUsage", method: "GET", path: "/crm/v2.1/{module}/{recordId}/webform_usage" },
  { id: "variables", method: "GET", path: VARIABLES },
  { id: "createVariables", method: "POST", path: VARIABLES },
  { id: "variable", method: "GET", path: `${VARIABLES}/{variable}` },
  { id: "updateVariable", method: "PUT", path: `${VARIABLES}/{variable}` },
  { id: "deleteVariable", method: "DELETE", path: `${VARIABLES}/{variable}` },
  { id: "variableGroups", method: "GET", path: "/crm/v2.2/settings/variable_groups" },
  { id: "raiseSignals", method: "POST", path: "/crm/v2.2/signals/notifications" },
] as const;

export interface ApiCallEntry {
  id: (typeof RECORDS)[number] | (typeof DEVELOPER)[number]["id"];
  method: string;
  path: string;
}
export const apiCatalog: readonly ApiCallEntry[] = [
  ...RECORDS.map((id) => ({ id, method: operations[id].method, path: operations[id].path })),
  ...DEVELOPER,
];
