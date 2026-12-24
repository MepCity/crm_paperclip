import type {
  ActivityFilterValue,
  CampaignFilterValue,
  ModuleApiName,
  RelatedModuleFilter,
  SystemFiltersValue,
} from "@crm/core/records";
import type { RelatedModuleDraft } from "@/components/records/list/related-module-filter-editor";
import type { SystemFilterDraft } from "@/components/records/list/system-filter-editor";
import type { AppliedFilter } from "./filter-operators";

/**
 * Everything the filter panel and the first-letter choice restrict a list by. The address
 * carries only a short key (`filter=`), so reload, the back button and "back to list" restore
 * the filter while the typed values stay out of URLs, history and server logs. The values live
 * in session storage: a key opened in another browser session shows the unfiltered list.
 */
export interface AppliedListFilter {
  filters: AppliedFilter[];
  activity: ActivityFilterValue | null;
  campaign: CampaignFilterValue | null;
  system: SystemFiltersValue | null;
  systemDrafts: Record<string, SystemFilterDraft>;
  related: RelatedModuleFilter[] | null;
  relatedDrafts: Record<string, RelatedModuleDraft>;
  letter: string | null;
  /** The choice of the toolbar: a territory and those below it. */
  territories: string[] | null;
  /** The saved filter this one was opened from. */
  savedId?: string | undefined;
}

export const NO_LIST_FILTER: AppliedListFilter = {
  filters: [],
  activity: null,
  campaign: null,
  system: null,
  systemDrafts: {},
  related: null,
  relatedDrafts: {},
  letter: null,
  territories: null,
};

const STORAGE_PREFIX = "mep:list-filter:";
/** Older filters of a module are dropped; the browser history rarely reaches further back. */
const KEPT_PER_MODULE = 30;

type StoredFilter = { key: string; viewId: string; value: AppliedListFilter };

const storageKey = (orgSlug: string, module: ModuleApiName) =>
  `${STORAGE_PREFIX}${orgSlug}:${module}`;

function readAll(orgSlug: string, module: ModuleApiName): StoredFilter[] {
  if (typeof sessionStorage === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(storageKey(orgSlug, module)) ?? "[]");
    return Array.isArray(parsed) ? (parsed as StoredFilter[]) : [];
  } catch {
    return [];
  }
}

/** True when the panel itself restricts the list; the first letter is not part of the panel. */
export function hasPanelFilter(value: AppliedListFilter): boolean {
  return (
    value.filters.length > 0 ||
    value.activity !== null ||
    value.campaign !== null ||
    value.system !== null ||
    value.related !== null
  );
}

export function readListFilter(
  orgSlug: string,
  module: ModuleApiName,
  viewId: string,
  key: string | null,
): AppliedListFilter {
  if (!key) return NO_LIST_FILTER;
  const stored = readAll(orgSlug, module).find(
    (entry) => entry.key === key && entry.viewId === viewId,
  );
  return stored ? { ...NO_LIST_FILTER, ...stored.value } : NO_LIST_FILTER;
}

/** Stores the filter and returns its address key; null when nothing restricts the list. */
export function writeListFilter(
  orgSlug: string,
  module: ModuleApiName,
  viewId: string,
  value: AppliedListFilter,
): string | null {
  if (!hasPanelFilter(value) && value.letter === null && !value.territories) return null;
  const entries = readAll(orgSlug, module);
  const content = JSON.stringify(value);
  // The same filter keeps its key, so applying it twice does not add a history entry.
  const known = entries.find(
    (entry) => entry.viewId === viewId && JSON.stringify(entry.value) === content,
  );
  const key = known?.key ?? crypto.randomUUID().slice(0, 8);
  const next = [
    ...entries.filter((entry) => entry.key !== key),
    { key, viewId, value: JSON.parse(content) as AppliedListFilter },
  ].slice(-KEPT_PER_MODULE);
  sessionStorage.setItem(storageKey(orgSlug, module), JSON.stringify(next));
  return key;
}
