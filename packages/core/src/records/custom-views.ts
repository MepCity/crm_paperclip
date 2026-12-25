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
  /** Those it is shared with take it as it is: their own columns and order do not apply. */
  locked: boolean;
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
  /** Omitted on an update: stays as it is. A view nobody else sees is never locked. */
  locked?: boolean;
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

/** A view keeps a tab, has one while it is open, or lost it when the person closed it. */
export const VIEW_TABS = ["pinned", "open", "closed"] as const;
export type ViewTab = (typeof VIEW_TABS)[number];

/** Stands in the place of a view id for what a person chose for a module as a whole. */
export const ALL_VIEWS = "*";
/** Stands in the place of a module for what a person chose for every list. */
export const ALL_MODULES = "*";

/** How a person set up one view. */
export interface ViewListSettings {
  /** Field names in their order, instead of the view's own. */
  columns?: readonly string[];
  /** Fields that stay in place while the others scroll. */
  fixed?: readonly string[];
  /** Pixels by field name. */
  widths?: Readonly<Record<string, number>>;
  wrapText?: boolean;
}
/** How a person set up the lists of a module; the page size counts for every module. */
export interface ModuleListSettings {
  presentation?: string;
  filterOpen?: boolean;
  perPage?: number;
}
export type ListSettings = ViewListSettings & ModuleListSettings;
/** A new value, or null to go back to what holds without a choice. */
export type SettingsChange<T> = { [K in keyof T]?: T[K] | null };

/** What one user chose for a view of a module. */
export interface ViewUserState {
  viewId: string;
  favorite: boolean;
  isDefault: boolean;
  lastUsedAt: string | null;
  filters: readonly SavedListFilter[];
  tab: ViewTab | null;
  /** When the tab got to where it is; tabs stand in this order. */
  tabAt: string | null;
  sort: SortSpec | null;
  /** Only of `ALL_VIEWS`. */
  asDropdown: boolean;
  /** Of `ALL_VIEWS`: the ones of the module. */
  settings: ListSettings;
  /** Of `ALL_VIEWS`: the ready-made views that are locked in the organization. */
  lockedReady: readonly string[];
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
  tab?: ViewTab;
  /** Null takes the person's own order off again. */
  sort?: SortSpec | null;
  /** The settings that are not named stay. */
  settings?: SettingsChange<ViewListSettings>;
}

export const MAX_CARRIED_VIEWS = 500;

/** What a person chose for the views of a module together. */
export interface ModuleViewsChange {
  /** The views are offered in a dropdown instead of tabs. */
  asDropdown?: boolean;
  /** The settings that are not named stay. */
  settings?: SettingsChange<ModuleListSettings>;
  /**
   * Choices an older version kept in the browser, tabs in their order. They only fill what the
   * account does not know yet.
   */
  carried?: readonly {
    viewId: string;
    tab?: ViewTab;
    sort?: SortSpec;
    settings?: ViewListSettings;
  }[];
  /** The same for the module as a whole. */
  carriedSettings?: ModuleListSettings;
}

export interface ViewUserStateRepository {
  list(ctx: OrgContext, module: string): Promise<readonly ViewUserState[]>;
  /** Locks a ready-made view for the organization, or opens it again. */
  lockReady(
    ctx: OrgContext,
    module: string,
    view: { id: string; name: string },
    locked: boolean,
  ): Promise<void>;
  change(
    ctx: OrgContext,
    module: string,
    viewId: string,
    change: ViewUserStateChange,
  ): Promise<void>;
  changeModule(ctx: OrgContext, module: string, change: ModuleViewsChange): Promise<void>;
}
