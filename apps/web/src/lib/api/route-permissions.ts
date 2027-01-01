import { isPicklistHistoryModule } from "@crm/core/records";
import {
  REQUEST_MODULE as M,
  type PermissionSpec,
  type RoutePermission,
} from "@/lib/access/route-permission";

/**
 * Permission declarations of every wire operation (ADR 0017 §7.1), keyed by
 * `"<METHOD> <path template>"`. `operationRoute` and `transferRoute` look their
 * operation up here and refuse to bind an undeclared one.
 */
const record = (action: "view" | "create" | "edit" | "delete"): RoutePermission => ({
  module: M,
  action,
});
const tool = (
  moduleList: "massUpdate" | "massDelete" | "changeOwner" | "convert" | "findAndMerge",
  action: "view" | "create" | "edit" | "delete",
): RoutePermission => ({ allOf: [{ moduleList, module: M }, record(action)] });
const transfer = (
  moduleList: "importModules" | "exportModules",
  action?: "create",
): RoutePermission =>
  action ? { allOf: [{ moduleList, module: M }, record(action)] } : { moduleList, module: M };
const historyModule =
  (ordinary: RoutePermission): PermissionSpec =>
  ({ params }) =>
    isPicklistHistoryModule(params?.module ?? "")
      ? { memberOnly: "History permissions follow the parent, checked by the service." }
      : ordinary;
const customize: RoutePermission = { configure: M };
const manageViews: RoutePermission = { tool: "manageViews" };

export const OPERATION_PERMISSIONS: Record<string, PermissionSpec> = {
  "POST /crm/v2.2/actions/search": {
    memberOnly: "Cross-module search; the record access policy filters candidates per module.",
  },
  "POST /crm/v2.2/{module}/actions/duplicate_groups": record("view"),
  "POST /crm/v2.2/{module}/actions/merge": tool("findAndMerge", "edit"),
  // A document needs edit, like its page; the service checks that its target may be created.
  "POST /crm/v2.2/{module}/{recordId}/actions/convert": ({ params }) =>
    ["Quotes", "Sales_Orders"].includes(params?.module ?? "")
      ? record("edit")
      : {
          allOf: [
            { moduleList: "convert", module: M },
            { module: "Leads", action: "edit" },
          ],
        },
  "GET /crm/v2.2/{module}/{recordId}/actions/convert": record("view"),
  "GET /crm/v2.2/{module}/{recordId}/price_books": {
    allOf: [record("view"), { module: "Price_Books", action: "view" }],
  },
  "POST /crm/v2.2/{module}/actions/preview_lines": { anyOf: [record("create"), record("edit")] },
  "GET /crm/v2.2/{module}/actions/guided_flows": { anyOf: [record("create"), record("edit")] },
  "POST /crm/v2.2/{module}/actions/guided_products": {
    allOf: [{ anyOf: [record("create"), record("edit")] }, { module: "Products", action: "view" }],
  },
  "POST /crm/v2.2/{module}/actions/deduplicate": tool("findAndMerge", "edit"),
  "GET /crm/v2.2/org/currencies": { memberOnly: "Currency list is read by every record form." },
  "GET /crm/v2.2/settings/booking": {
    memberOnly: "Every booking window reads the opening hours and preferences.",
  },
  "PUT /crm/v2.2/settings/booking": { admin: "moduleCustomization" },
  "GET /crm/v2.2/{module}/{recordId}/booking_times": record("view"),
  "GET /crm/v2.2/{module}/{recordId}/pending_appointments": record("edit"),
  "POST /crm/v2.2/{module}/{recordId}/actions/retire": record("edit"),
  // The record service leaves the rights on modules to the routes, and a plan is made of tasks.
  "POST /crm/v2.2/{module}/actions/from_template": {
    allOf: [record("create"), { module: "Tasks", action: "create" }],
  },
  "POST /crm/v2.2/{module}/{recordId}/actions/save_as_template": record("create"),
  "GET /crm/v2.2/org/taxes": { memberOnly: "Tax rates are read by every form with lines." },
  "PUT /crm/v2.2/org/taxes": { admin: "manageCurrencies" },
  "GET /crm/v2.2/settings/modules/{module}": {
    memberOnly: "Module metadata drives every screen; hidden fields are dropped by the policy.",
  },
  "PATCH /crm/v2.2/settings/modules/{module}": customize,
  "GET /crm/v2.2/settings/fields": {
    memberOnly: "Field metadata drives every screen; hidden fields are dropped by the policy.",
  },
  "POST /crm/v2.2/settings/fields": customize,
  "PATCH /crm/v2.2/settings/fields": customize,
  "DELETE /crm/v2.2/settings/fields": customize,
  "GET /crm/v2.2/settings/fields/uses": customize,
  "PATCH /crm/v2.2/settings/conversion_mapping": { admin: "moduleCustomization" },
  "GET /crm/v2.2/settings/map_dependency": customize,
  "POST /crm/v2.2/settings/map_dependency": customize,
  "PATCH /crm/v2.2/settings/map_dependency": customize,
  "DELETE /crm/v2.2/settings/map_dependency": customize,
  "GET /crm/v2.2/settings/layout_rules": customize,
  "POST /crm/v2.2/settings/layout_rules": customize,
  "PATCH /crm/v2.2/settings/layout_rules": customize,
  "DELETE /crm/v2.2/settings/layout_rules": customize,
  "GET /crm/v2.2/settings/validation_rules": customize,
  "POST /crm/v2.2/settings/validation_rules": customize,
  "PATCH /crm/v2.2/settings/validation_rules": customize,
  "DELETE /crm/v2.2/settings/validation_rules": customize,
  "GET /crm/v2.1/settings/layouts": { memberOnly: "Layouts drive every record form." },
  "PATCH /crm/v2.1/settings/layouts": customize,
  "GET /crm/v9/settings/custom_views": {
    memberOnly: "Views are listed per module in every list screen.",
  },
  "POST /crm/v9/settings/custom_views": manageViews,
  "GET /crm/v9/settings/custom_views/{viewId}": { memberOnly: "View definition read." },
  "PATCH /crm/v9/settings/custom_views/{viewId}": manageViews,
  "DELETE /crm/v9/settings/custom_views/{viewId}": manageViews,
  "PUT /crm/v9/settings/custom_views/{viewId}/state": {
    memberOnly: "Everyone keeps their own favourite, default, tabs and order of a view.",
  },
  "PUT /crm/v9/settings/custom_views/{viewId}/lock": manageViews,
  "PUT /crm/v9/settings/custom_views/state": {
    memberOnly: "Everyone chooses how the views of a module are offered to them.",
  },
  "GET /crm/v9/settings/custom_views/share_subjects": manageViews,
  "GET /crm/v9/settings/kanban_views": { memberOnly: "Kanban view list read." },
  "GET /crm/v9/settings/kanban_views/{viewId}": { memberOnly: "Kanban view definition read." },
  "POST /crm/v9/settings/kanban_views": manageViews,
  "PUT /crm/v9/settings/kanban_views/{viewId}": manageViews,
  "POST /crm/v2.2/{module}/bulk": historyModule(record("view")),
  "POST /crm/v2.2/{module}/actions/lists": historyModule(record("view")),
  "POST /crm/v2.2/{module}/actions/grouped_counts": record("view"),
  "POST /crm/v2.2/{module}/actions/count": historyModule(record("view")),
  "GET /crm/v2.2/{module}/{recordId}": historyModule(record("view")),
  "GET /crm/v9/users": {
    memberOnly: "User picker; onlyListSubordinates is applied in the user list.",
  },
  "POST /crm/v2.2/{module}": record("create"),
  "PUT /crm/v2.2/{module}": record("edit"),
  // Which of the two a record needs is only known once it was looked for.
  "POST /crm/v2.2/{module}/upsert": { allOf: [record("create"), record("edit")] },
  "PUT /crm/v2.2/{module}/{recordId}": record("edit"),
  "DELETE /crm/v2.2/{module}/{recordId}": record("delete"),
  "POST /crm/v2.2/{module}/actions/delete_preview": record("delete"),
  "POST /crm/v2.2/{module}/actions/mass_delete": tool("massDelete", "delete"),
  "POST /crm/v2.2/{module}/actions/mass_update": tool("massUpdate", "edit"),
  "POST /crm/v2.2/{module}/actions/change_owner": tool("changeOwner", "edit"),
  // Transfer operations.
  "POST /crm/v2.2/{module}/actions/import_preview": historyModule(
    transfer("importModules", "create"),
  ),
  "POST /crm/v2.2/{module}/actions/import": historyModule(transfer("importModules", "create")),
  "GET /crm/v2.2/{module}/actions/import_sample": transfer("importModules"),
  "POST /crm/v2.2/{module}/actions/export": historyModule(transfer("exportModules")),
  "GET /crm/v9/settings/imports": {
    memberOnly: "Import history; the service scopes it to the actor.",
  },
  "GET /crm/v9/settings/imports/{importId}": {
    memberOnly: "Import detail; the service scopes it to the actor.",
  },
  "GET /crm/v9/settings/imports/{importId}/refused": {
    memberOnly: "Rows an import did not take; the service scopes it to the actor.",
  },
  "GET /crm/v9/settings/imports/{importId}/actions/undo": {
    memberOnly: "What an undo would delete; the service checks ownership and the delete right.",
  },
  "POST /crm/v9/settings/imports/{importId}/actions/undo": {
    memberOnly: "Undo of the actor's own import; the service checks ownership.",
  },
  "GET /crm/v9/settings/exports": {
    memberOnly: "Export history; the service scopes it to the actor.",
  },
  "GET /crm/v9/settings/exports/{exportId}/download": {
    memberOnly: "Download of the actor's own export; the service checks ownership.",
  },
};

export function operationPermission(method: string, path: string): PermissionSpec {
  const spec = OPERATION_PERMISSIONS[`${method} ${path}`];
  if (!spec) throw new Error(`Operation ${method} ${path} has no declared permission.`);
  return spec;
}

/** Tag and recycle-bin routes. */
export const TAGS_BIN_PERMISSIONS: Record<string, PermissionSpec> = {
  tags: record("view"),
  create: customize,
  update: customize,
  delete: customize,
  add: { allOf: [{ tool: "tags" }, record("edit")] },
  remove: { allOf: [{ tool: "tags" }, record("edit")] },
  bin: {
    memberOnly: "Lists the entries the actor deleted; the service widens it with dataManagement.",
  },
  restore: { memberOnly: "The service checks delete on the original module and the deleter." },
  purge: { admin: "dataManagement" },
  empty: { admin: "dataManagement" },
};
