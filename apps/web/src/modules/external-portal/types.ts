import type { AnyPortalModule as PortalModule, PortalModuleConfig } from "@crm/core/portals";

export type { PortalModule };
/** The modules the visitor may open; the others are not named. */
export type PortalModules = Partial<
  Record<PortalModule, Pick<PortalModuleConfig, "enabled" | "actions" | "fields">>
>;

export interface PortalUser {
  email: string;
  name: string;
  recordId: string;
  /** `Partner_Contacts` for a partner; a customer otherwise. */
  recordModule?: string;
}

export interface PortalMeta {
  name: string;
}

export interface PortalUserTypeConfig {
  modules: PortalModules;
}

export interface PortalSessionInfo {
  user: PortalUser;
  portal: PortalMeta | null;
  userType: PortalUserTypeConfig | null;
  /** List values with a name other than what is stored, by module and field. */
  valueNames?: PortalValueNames;
}

export type PortalValueNames = Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>
>;

export interface PortalListPageInfo {
  page: number;
  per_page: number;
  more_records: boolean;
  sort_by: string;
  sort_order: "asc" | "desc";
}

export interface PortalListPage {
  data: readonly Record<string, unknown>[];
  info: PortalListPageInfo;
}

export interface PortalRecordDetail {
  data: Record<string, unknown>;
}
