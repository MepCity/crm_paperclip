import type { ClosedApps } from "../apps/access";
import type { AppId } from "../apps/model";
import type { AudienceSubject } from "../audience/model";
import type { FieldMask, MaskingSettings } from "../masking/model";
import type { ProfilePermissions } from "./catalogue";
import type { WayOut } from "./channel";
import type { HierarchySettings } from "./hierarchy";
import type { TeamModuleAccess, TeamProfile, TeamProfiles } from "./team-model";

/** Record access level, totally ordered: none < read < read_write < read_write_delete. */
export type AccessLevel = "none" | "read" | "read_write" | "read_write_delete";
/** Per-module default access of the organisation (ADR 0017 §1). */
export type DefaultAccess =
  | "private"
  | "public_read"
  | "public_read_write"
  | "public_read_write_delete";
/** Field access per profile x module x field. Absent row = `read_write`. */
export type FieldAccessMode = "read_write" | "read_only" | "hidden";
export type StoredFieldAccess = Exclude<FieldAccessMode, "read_write">;
export type ProfileKind = "administrator" | "standard" | "custom";
export type ModuleAction = "view" | "create" | "edit" | "delete";
export type SharingLevel = Exclude<AccessLevel, "none">;
/** What a record operation needs from the record access level. */
export type RecordOperation = "read" | "edit" | "delete";

export type SubjectKind = "role" | "role_and_subordinates" | "group";
export type GroupMemberKind =
  | "user"
  | "role"
  | "role_and_subordinates"
  | "group"
  | "territory"
  | "territory_and_subordinates";

export const ACCESS_LEVELS: readonly AccessLevel[] = [
  "none",
  "read",
  "read_write",
  "read_write_delete",
];
export const DEFAULT_ACCESS_VALUES: readonly DefaultAccess[] = [
  "private",
  "public_read",
  "public_read_write",
  "public_read_write_delete",
];

export type AccessRoleRow = {
  id: string;
  name: string;
  parentRoleId: string | null;
  shareWithPeers: boolean;
};
export type AccessMemberRow = {
  userId: string;
  roleId: string;
  profileId: string;
  /** The manager, kept while roles decide too (ADR 0056); absent or null without one. */
  reportsTo?: string | null;
};
export type AccessGroupMemberRow = { groupId: string; kind: GroupMemberKind; memberId: string };
export type AccessSharingRuleRow = {
  id: string;
  module: string;
  sourceKind: SubjectKind;
  sourceId: string;
  targetKind: SubjectKind;
  targetId: string;
  level: SharingLevel;
};
export type AccessFieldRow = { module: string; field: string; access: StoredFieldAccess };

export type AccessTerritoryRow = {
  id: string;
  parentId: string | null;
  managerId: string | null;
  memberIds: readonly string[];
  permission: "read" | "read_write_delete";
};

/** One team module with the place of the viewer in it (ADR 0046). */
export type AccessTeamModuleRow = {
  module: string;
  profile: TeamProfile | null;
  profiles: TeamProfiles;
  /** Who the teamspace of the module is for. */
  teamspace: { id: string; everyone: boolean; subjects: readonly AudienceSubject[] };
};

/** Raw rows of one organisation: the input of the pure snapshot builder. */
export type AccessData = {
  orgId: string;
  userId: string;
  version: number;
  profile: { id: string; name?: string; kind: ProfileKind; permissions: ProfilePermissions };
  fieldRows: readonly AccessFieldRow[];
  roles: readonly AccessRoleRow[];
  members: readonly AccessMemberRow[];
  /** Whether roles or managers decide who is below whom; absent stands for roles. */
  hierarchy?: HierarchySettings;
  groupMembers: readonly AccessGroupMemberRow[];
  defaults: readonly { module: string; level: DefaultAccess }[];
  rules: readonly AccessSharingRuleRow[];
  /** Absent or empty while the organisation does not use territories. */
  territories?: readonly AccessTerritoryRow[];
  /** Every team module of the organisation, also those the viewer has no part in. */
  teamModules?: readonly AccessTeamModuleRow[];
  /** Apps the organisation did not install, with their fields in other modules (ADR 0059). */
  closedApps?: ClosedApps;
  /** Absent while the organisation masks no field. */
  masking?: MaskingSettings;
  /** The production organisation of a sandbox, whose masks hold here (ADR 0043). */
  sandboxOf?: string;
};

/** Everything the engine needs to decide for one user in one organisation (ADR 0017 §5). */
export type AccessSnapshot = {
  orgId: string;
  userId: string;
  version: number;
  profileId: string;
  profileName?: string;
  profileKind: ProfileKind;
  permissions: ProfilePermissions;
  fieldAccess: ReadonlyMap<string, ReadonlyMap<string, FieldAccessMode>>;
  /** Fields that the way of reading leaves out for everybody, administrators too (ADR 0042). */
  withheld?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Module -> field -> the mask the viewer meets (ADR 0053); who may see the value has it open. */
  masks?: ReadonlyMap<string, ReadonlyMap<string, FieldMask>>;
  /** What `masks` is made from; only while the organisation masks a field. */
  masking?: MaskingSettings;
  /** The production organisation of a sandbox. */
  sandboxOf?: string;
  /** The ways out of the application that `masks` is made for. */
  ways?: readonly WayOut[];
  /** Record module -> records that nobody reads this way, with their notes and files. */
  held?: ReadonlyMap<string, ReadonlySet<string>>;
  roleId: string;
  /** module -> owner user id -> level the viewer gets on records that user owns. */
  ownerLevels: ReadonlyMap<string, ReadonlyMap<string, AccessLevel>>;
  /** module -> level granted to everybody by the module default. */
  defaults: ReadonlyMap<string, AccessLevel>;
  /** Everybody below the viewer in the hierarchy the organisation chose (`hierarchy.ts`). */
  subordinateUserIds: ReadonlySet<string>;
  isSubordinateOf?(userId: string): boolean;
  territoryIds?: ReadonlySet<string>;
  /** Groups the viewer belongs to, directly or through a role or another group. */
  groupIds?: ReadonlySet<string>;
  /** Whether other roles, held by somebody or not, or other people report to the viewer. */
  managesRoles?: boolean;
  /** Territory id -> level on the records in it (ADR 0040); without an entry it gives nothing. */
  territoryLevels?: ReadonlyMap<string, AccessLevel>;
  /** Territories whose records the viewer may put in and take out by hand. */
  managedTerritoryIds?: ReadonlySet<string>;
  /** The team modules of the organisation; in them only this decides (ADR 0046). */
  teamModules?: ReadonlyMap<string, TeamModuleAccess>;
  /** Apps that are not installed; what they bring is there for nobody (ADR 0059). */
  closedApps?: ReadonlySet<AppId>;
};

/** The permission payload sent to the browser (ADR 0017 §8). No record data. */
export type ClientModulePermissions = {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  import: boolean;
  export: boolean;
  massUpdate: boolean;
  massDelete: boolean;
  changeOwner: boolean;
  convert: boolean;
  merge: boolean;
  print: boolean;
  enrollCadence: boolean;
  sendEmail: boolean;
  massEmail: boolean;
  /** Lock single records by hand. */
  lock: boolean;
  /** Share single records with others. */
  share: boolean;
};
export type ClientPermissions = {
  profile: { id: string; name: string; kind: ProfileKind };
  modules: Record<string, ClientModulePermissions>;
  features: ProfilePermissions["features"];
  tools: { manageViews: boolean; tags: boolean; recordTimeline: boolean; manageDealTeam: boolean };
  admin: {
    userManagement: boolean;
    moduleCustomization: boolean;
    manageCurrencies: boolean;
    customizeHome: boolean;
    manageAutomation: boolean;
    manageTemplates: boolean;
    emailSettings: boolean;
    dataManagement: boolean;
    manageWebforms: boolean;
    manageCalendarBooking: boolean;
    manageJourneys: boolean;
    manageIntegrations: boolean;
    managePortals: boolean;
    manageCompliance: boolean;
    manageMotivator: boolean;
    manageMcpServers: boolean;
    manageIncentives: boolean;
    manageTeamspace: boolean;
    createTeamModule: boolean;
    manageSandbox: boolean;
    managePartners: boolean;
    manageAbm: boolean;
  };
  onlyListSubordinates: boolean;
  /** Apps that are not installed (ADR 0059); their modules are in no list and no choice. */
  closedApps?: AppId[];
  /** The viewer's profile in each team module they have a part in, and where the module is. */
  teamModules?: Record<
    string,
    {
      profile: TeamProfile;
      teamspaceId: string;
      asks: boolean;
      /** Notes and files of its records that stay closed to the person. */
      closedLists?: ("notes" | "attachments")[];
    }
  >;
};
