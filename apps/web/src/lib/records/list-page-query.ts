import type {
  FieldDefinition,
  ListQuery,
  ListView,
  ListViewSummary,
  ModuleApiName,
  ModuleMetadata,
} from "@crm/core/records";
import { isActivityParent } from "@crm/core/records/activities";
import { isLockable, LOCK_FIELD } from "@crm/core/records/locking";
import { listNameFields } from "@/components/records/list/person-name";
import { lastUsedViews } from "@/components/records/list/view-tabs";
import type { ListPresentation } from "@/components/records/presentations/presentation";
import { type ListSearchState, listQueryFromSearchState } from "./list-search-params";
import type { SortFieldLabelConfig } from "./sort-fields";

export interface ListQueryConfig extends SortFieldLabelConfig {
  module: ModuleApiName;
  defaultPresentation?: ListPresentation;
  /** Omitted offers all presentations. */
  presentations?: readonly ListPresentation[];
  /** Boolean field marking all-day rows. */
  allDayField?: string;
}

/** The user's own default, else the view used last, else the module's ready-made default. */
export function landingViewId(views: readonly ListViewSummary[]): string | null {
  const view =
    views.find((candidate) => candidate.userDefault) ??
    lastUsedViews(views)[0] ??
    views.find((candidate) => candidate.isDefault);
  return view?.id ?? null;
}

/** Whoever a locked view is shared with sees it as it is. */
export const isFixedView = (view: ListViewSummary | undefined) =>
  Boolean((view?.details?.locked && !view.editable) || view?.readyLock?.binds);

export function listColumnNames(
  view: ListView | undefined,
  saved: readonly string[] | undefined,
  fixed: boolean,
  fields: readonly FieldDefinition[] | undefined,
) {
  const columns = view?.columns ?? [];
  if (!saved || fixed) return columns;
  if (!fields) return [];
  // A field that is gone, or closed to the person by now, would make the server refuse the list.
  const known = new Set(fields.map(({ apiName }) => apiName));
  const left = saved.filter((name) => known.has(name));
  return left.length ? left : columns;
}

export function listFieldDependencies(metadata: ModuleMetadata | undefined) {
  const names = new Set(metadata?.fields.map(({ apiName }) => apiName));
  return metadata?.fieldDependencies?.filter(({ parent }) => names.has(parent));
}

/** The record page needs only ids to offer navigation without a previously opened list. */
export const recordNavigationQuery = (viewId: string): ListQuery => ({
  viewId,
  page: 1,
  perPage: 30,
  fields: [],
});

export function listPageQuery({
  viewId,
  columns,
  metadata,
  config,
  state,
  eligibleSortFields,
  canvasFields = [],
  restrictions = {},
}: {
  viewId: string;
  columns: readonly string[];
  metadata: ModuleMetadata | undefined;
  config: Pick<ListQueryConfig, "module" | "allDayField">;
  state: ListSearchState;
  eligibleSortFields: ReadonlySet<string>;
  canvasFields?: readonly string[];
  restrictions?: Pick<
    ListQuery,
    "filters" | "activityFilter" | "campaignFilter" | "systemFilters" | "relatedModules"
  >;
}): ListQuery | null {
  if (!columns.length) return null;
  const fields = [
    ...new Set([
      ...columns,
      ...(config.allDayField ? [config.allDayField] : []),
      ...(isLockable(metadata?.fields ?? []) ? [LOCK_FIELD] : []),
      // What the mass update may offer depends on these.
      ...(listFieldDependencies(metadata)?.map(({ parent }) => parent) ?? []),
      ...canvasFields,
      ...listNameFields(columns, metadata?.fields),
    ]),
  ];
  return {
    ...listQueryFromSearchState(viewId, fields, state, eligibleSortFields),
    ...restrictions,
    ...(isActivityParent(config.module) ? { includeActivitySummary: true } : {}),
  };
}
