import type { ListQuery, ModuleApiName } from "@crm/core/records";

const STORAGE_PREFIX = "mep:print-list-query:";

function key(orgSlug: string, module: ModuleApiName): string {
  return `${STORAGE_PREFIX}${orgSlug}:${module}`;
}

/** Hands the list's current query (view, filters, sort, page) to the print page. */
export function writePrintListQuery(orgSlug: string, module: ModuleApiName, query: ListQuery) {
  try {
    window.sessionStorage.setItem(key(orgSlug, module), JSON.stringify(query));
  } catch {
    // Storage unavailable: the print page falls back to the plain view.
  }
}

export function readPrintListQuery(
  orgSlug: string,
  module: ModuleApiName,
  viewId: string,
): ListQuery | null {
  try {
    const raw = window.sessionStorage.getItem(key(orgSlug, module));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ListQuery;
    return parsed.viewId === viewId ? parsed : null;
  } catch {
    return null;
  }
}

/** Which records of the handed over page get a mailing label. */
export function writeLabelRecords(orgSlug: string, module: ModuleApiName, ids: readonly string[]) {
  try {
    window.sessionStorage.setItem(`${key(orgSlug, module)}:labels`, JSON.stringify(ids));
  } catch {
    // Storage unavailable: the page has a label for every record of the view.
  }
}

export function readLabelRecords(orgSlug: string, module: ModuleApiName): readonly string[] | null {
  try {
    const ids: unknown = JSON.parse(
      window.sessionStorage.getItem(`${key(orgSlug, module)}:labels`) ?? "null",
    );
    return Array.isArray(ids) ? ids.map(String) : null;
  } catch {
    return null;
  }
}

const PRINT_SELECTION_LIMIT = 100;

export function writePrintSelection(
  orgSlug: string,
  module: ModuleApiName,
  viewId: string,
  ids: readonly string[],
) {
  try {
    window.sessionStorage.setItem(
      `${key(orgSlug, module)}:selected`,
      JSON.stringify({ viewId, ids: [...new Set(ids)].slice(0, PRINT_SELECTION_LIMIT) }),
    );
  } catch {
    // The standard preview still opens on the current view.
  }
}

export function readPrintSelection(orgSlug: string, module: ModuleApiName, viewId: string) {
  try {
    const selection = JSON.parse(
      window.sessionStorage.getItem(`${key(orgSlug, module)}:selected`) ?? "null",
    ) as { viewId: string; ids: unknown } | null;
    if (selection?.viewId !== viewId || !Array.isArray(selection.ids)) return null;
    const ids = selection.ids.filter((id): id is string => typeof id === "string" && id !== "");
    return ids.length ? [...new Set(ids)].slice(0, PRINT_SELECTION_LIMIT) : null;
  } catch {
    return null;
  }
}
