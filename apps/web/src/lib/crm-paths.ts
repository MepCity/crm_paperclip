/** Organization-scoped CRM page paths (ADR 0004 §2). */
export const CRM_ORG_PATH_PREFIX = "/crm";

export function orgBasePath(orgSlug: string): string {
  return `${CRM_ORG_PATH_PREFIX}/${encodeURIComponent(orgSlug)}`;
}

/** Modules whose address differs from their API name. */
const MODULE_TABS: Readonly<Record<string, string>> = {
  Events: "Meetings",
  Price_Books: "PriceBooks",
  Services__s: "Services",
  Appointments__s: "Appointments",
  Partner_Companies: "PartnerCompanies",
  Partner_Contacts: "PartnerContacts",
  Deal_Registrations: "DealRegistrations",
  Sales_Orders: "SalesOrders",
  Purchase_Orders: "PurchaseOrders",
};

export function moduleTab(moduleApiName: string): string {
  return MODULE_TABS[moduleApiName] ?? moduleApiName;
}

export function moduleTabPath(
  orgSlug: string,
  moduleApiName: string,
  ...segments: string[]
): string {
  return [
    orgBasePath(orgSlug),
    "tab",
    ...[moduleTab(moduleApiName), ...segments].map(encodeURIComponent),
  ].join("/");
}

export function moduleListDefaultPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "list");
}

export function moduleListCustomPath(
  orgSlug: string,
  moduleApiName: string,
  viewId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, "custom-view", viewId, "list");
}

/** The pages that create, change, copy and list the views of a module. */
export function moduleViewCreatePath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "custom-views", "create");
}

export function moduleViewEditPath(orgSlug: string, moduleApiName: string, viewId: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "custom-views", viewId, "edit");
}

export function moduleViewClonePath(
  orgSlug: string,
  moduleApiName: string,
  viewId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, "custom-views", viewId, "clone");
}

export function moduleViewsManagePath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "custom-views", "manage");
}

/** The pages that list, create, show and change the macros of a module. */
export function macrosPath(orgSlug: string, moduleApiName: string, ...segments: string[]): string {
  const path = [orgBasePath(orgSlug), "settings/macro", ...segments.map(encodeURIComponent)];
  return `${path.join("/")}?module=${encodeURIComponent(moduleApiName)}`;
}

export function moduleRecordPath(orgSlug: string, moduleApiName: string, recordId: string): string {
  return moduleTabPath(orgSlug, moduleApiName, recordId);
}

export function moduleRecordEditPath(
  orgSlug: string,
  moduleApiName: string,
  recordId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, recordId, "edit");
}

export function moduleRecordClonePath(
  orgSlug: string,
  moduleApiName: string,
  recordId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, recordId, "clone");
}

export function moduleRecordConvertPath(
  orgSlug: string,
  moduleApiName: string,
  recordId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, recordId, "convert");
}

export function moduleRecordMergePath(
  orgSlug: string,
  moduleApiName: string,
  recordId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, recordId, "merge");
}

export function moduleRecordPrintPath(
  orgSlug: string,
  moduleApiName: string,
  recordId: string,
  options: { pdf?: boolean } = {},
): string {
  const path = moduleTabPath(orgSlug, moduleApiName, recordId, "print");
  return options.pdf ? `${path}?pdf=1` : path;
}

export function moduleListPrintPath(
  orgSlug: string,
  moduleApiName: string,
  viewId?: string,
): string {
  const path = moduleTabPath(orgSlug, moduleApiName, "print");
  return viewId ? `${path}?viewId=${encodeURIComponent(viewId)}` : path;
}

/** Conflict groups of a module-wide cleanup, carrying the match fields it ran on. */
export function moduleDeduplicatePath(
  orgSlug: string,
  moduleApiName: string,
  fields: readonly string[] = [],
): string {
  const params = new URLSearchParams();
  if (fields.length > 0) params.set("fields", fields.join(","));
  return withSearchParams(moduleTabPath(orgSlug, moduleApiName, "deduplicate"), params);
}

export function moduleCreatePath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "create");
}

export function moduleTagsPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "tags");
}

export function moduleDraftsPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "drafts");
}

/** The mass e-mails of a module. */
export function moduleMassEmailPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "mass-email");
}

export function moduleSplitViewCreatePath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "split-views", "create");
}

export function moduleSplitViewEditPath(
  orgSlug: string,
  moduleApiName: string,
  splitId: string,
): string {
  return moduleTabPath(orgSlug, moduleApiName, "split-views", splitId, "edit");
}

/** Finds records by conditions and carries a mass action out on them. */
export function moduleMassToolPath(orgSlug: string, moduleApiName: string, type: string): string {
  return `${moduleTabPath(orgSlug, moduleApiName, "actions", "mass-tools")}?${new URLSearchParams({ type })}`;
}

/** Web form submissions of a module that wait for approval. */
export function moduleSubmissionsPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "submissions");
}

export function routeSearchParams(query: Record<string, string | string[] | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [key, values] of Object.entries(query))
    for (const value of typeof values === "string" ? [values] : (values ?? []))
      params.append(key, value);
  return params;
}

export function withSearchParams(path: string, params: URLSearchParams): string {
  const query = params.toString();
  return query.length > 0 ? `${path}?${query}` : path;
}

export function moduleImportPath(orgSlug: string, moduleApiName: string): string {
  return moduleTabPath(orgSlug, moduleApiName, "import");
}

/** Notes are imported onto the records of one module. */
export function notesImportPath(orgSlug: string, moduleApiName: string): string {
  return `${moduleImportPath(orgSlug, moduleApiName)}?content=notes`;
}

export function importHistoryPath(orgSlug: string): string {
  return `${orgBasePath(orgSlug)}/settings/import-history`;
}

export function recycleBinPath(orgSlug: string): string {
  return `${orgBasePath(orgSlug)}/settings/recycle-bin`;
}

export function dataBackupPath(orgSlug: string): string {
  return `${orgBasePath(orgSlug)}/settings/data-backup`;
}

export function exportHistoryPath(orgSlug: string): string {
  return `${orgBasePath(orgSlug)}/settings/export-history`;
}
