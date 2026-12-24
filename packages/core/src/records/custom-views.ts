import type { OrgContext } from "../tenancy/types";
import type { Criteria, RelatedModuleFilter, SortSpec } from "./contract";

export const MAX_VIEW_CRITERIA = 25;
export const VIEW_ACCESS = ["only_me", "everyone", "selected"] as const;
export type ViewAccess = (typeof VIEW_ACCESS)[number];

/** Who besides its owner and the administrators sees a view. */
export interface ViewSharing {
  access: ViewAccess;
  /** Only with `selected`. */
  userIds: readonly string[];
  roleIds: readonly string[];
}

/** The section of the view menu a view of an organization belongs to, seen by one viewer. */
export type ViewCategory =
  | "created_by_me"
  | "shared_with_me"
  | "public_views"
  | "other_users_views";

/** Facts about a saved view that a system view does not have. */
export interface ViewDetails {
  sharing: ViewSharing;
  createdBy: string;
  createdTime: string;
  modifiedBy: string;
  modifiedTime: string;
}

export interface CustomViewInput {
  name: string;
  columns: readonly string[];
  /** Omitted on an update: the stored criteria stay, as for a viewer who may not read them. */
  criteria?: Criteria | null;
  /** Omitted: likewise the stored ones. */
  relatedModules?: readonly RelatedModuleFilter[];
  sort: SortSpec | null;
  sharing: ViewSharing;
}

export const MAX_SAVED_FILTERS = 50;
export const MAX_SAVED_FILTER_NAME = 100;
/** Bytes of all filters of one view; the table itself takes no more than ten times this. */
export const MAX_SAVED_FILTERS_SIZE = 100_000;

/** A filter one user keeps on a view; `value` belongs to the screen that wrote it. */
export interface SavedListFilter {
  id: string;
  name: string;
  value: Readonly<Record<string, unknown>>;
}

/** What one user chose for a view of a module. */
export interface ViewUserState {
  viewId: string;
  favorite: boolean;
  isDefault: boolean;
  lastUsedAt: string | null;
  filters: readonly SavedListFilter[];
}

export interface ViewUserStateChange {
  favorite?: boolean;
  /** At most one view per module is a user's default. */
  isDefault?: boolean;
  used?: boolean;
  /** Adds this filter, or replaces the one with its id. The others stay: a second tab saves too. */
  saveFilter?: SavedListFilter;
  /** Id of the filter to remove. */
  deleteFilter?: string;
}

export interface ViewUserStateRepository {
  list(ctx: OrgContext, module: string): Promise<readonly ViewUserState[]>;
  change(
    ctx: OrgContext,
    module: string,
    viewId: string,
    change: ViewUserStateChange,
  ): Promise<void>;
}
