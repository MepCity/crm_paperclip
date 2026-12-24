import { catalogueNameOf, isCatalogueModule, profileModuleOf } from "../access/catalogue";
import {
  can,
  fieldAccess,
  isClosedTeamModule,
  levelAllows,
  maxLevel,
  recordLevel,
} from "../access/evaluate";
import type { TeamChildAction } from "../access/team-model";
import type { AccessLevel, AccessSnapshot, ModuleAction, RecordOperation } from "../access/types";
import { configures } from "../access-gate";
import { errorText, ForbiddenError, NotFoundError, RecordLockedError } from "../errors";
import type { Criteria, FieldValue, SortSpec } from "./contract";
import { listedAccess } from "./deal-team";
import { PROCESSING_STOPPED } from "./restrictions";
import { sameValue } from "./same-value";
import { isTerritoryModule, territoryFieldOf } from "./territories";

export type AdminKey =
  | "userManagement"
  | "moduleCustomization"
  | "manageCurrencies"
  | "customizeHome"
  | "manageAutomation"
  | "manageTemplates"
  | "emailSettings"
  | "dataManagement"
  | "manageWebforms"
  | "manageJourneys"
  | "manageIntegrations"
  | "managePortals"
  | "manageCompliance"
  | "manageMotivator"
  | "managePartners"
  | "manageIncentives"
  | "manageTeamspace"
  | "createTeamModule";
export type AppointmentAction = "complete" | "reschedule" | "cancel";
export type ModuleTool =
  | "convert"
  | "findAndMerge"
  | "changeOwner"
  | "massUpdate"
  | "massDelete"
  | "lock";

/** Loads the viewer's access snapshot lazily (the fixture service is built synchronously). */
export type RecordAccessSource = () => Promise<AccessSnapshot>;

/** Per-request decisions of ADR 0017 §4 over one snapshot. */
export interface RecordAccessChecker {
  /** Access level the viewer has on a stored record (owner semantics of its module). */
  level(module: string, fields: Readonly<Record<string, FieldValue>>): AccessLevel;
  /** True when the record is at least readable. */
  visible(module: string, fields: Readonly<Record<string, FieldValue>>): boolean;
  /** 404 when invisible, 403 `permission_denied` when readable but too low for `operation`. */
  assert(
    module: string,
    fields: Readonly<Record<string, FieldValue>>,
    operation: RecordOperation,
  ): void;
  /** Profile gate for a module action (ADR 0017 §4.1). */
  can(module: string, action: ModuleAction): boolean;
  /**
   * Profile module-view gate for any record-store module, the same rule the route gate applies:
   * child modules use their feature key, non-catalogue modules their parent module (MEP-1516).
   */
  canView(module: string): boolean;
  /** Whether the module exists for the viewer at all; a team module only does for its people. */
  knows(module: string): boolean;
  /** Whether the viewer changes how the module works: its fields, its locking. */
  configures(module: string): boolean;
  /** Whether the module is a team module, where only its own profiles decide. */
  isTeamModule(module: string): boolean;
  /** Notes and files on records of a team module, which each of its profiles has or has not. */
  childAllowed(parentModule: string, action: TeamChildAction): boolean;
  /** What the profile may do with an appointment besides editing it. */
  appointment(action: AppointmentAction): boolean;
  /**
   * Whether the viewer may give the record another owner or merge it. A place in the team of a
   * deal lets somebody work on it, never decide whose it is (ADR 0049).
   */
  mayHandOver(module: string, fields: Readonly<Record<string, FieldValue>>): boolean;
  /** Organisation-level administration key (`admin.dataManagement`, ...). */
  admin(name: AdminKey): boolean;
  /** Module-list tool permission (`tools.convert`, `tools.findAndMerge`, ...). */
  tool(name: ModuleTool, module: string): boolean;
  /** Whether the viewer may put records in this territory and take them out by hand. */
  managesTerritory(id: string): boolean;
  /** Whether the profile lets the viewer change the teams of deals. */
  readonly managesDealTeams: boolean;
  /** The fields the profile hides, without those that would only tell the value of one. */
  hiddenByProfile(module: string): ReadonlySet<string>;
  /** Hidden fields are refused; read-only fields only when the value changes (403 `field_forbidden`). */
  assertWrite(
    module: string,
    input: Readonly<Record<string, FieldValue>>,
    stored?: Readonly<Record<string, FieldValue>>,
  ): void;
  hiddenFields(module: string): ReadonlySet<string>;
  readOnlyFields(module: string): ReadonlySet<string>;
  /** Hidden fields in filters, sort or group-by are rejected (403 `field_forbidden`). */
  assertCriteria(module: string, criteria?: Criteria, sort?: SortSpec, groupBy?: string): void;
  /** Who asks, for things that belong to users and roles. */
  readonly viewer: {
    userId: string;
    roleId: string;
    profileId: string;
    administrator: boolean;
    managesViews: boolean;
  };
  /** Removes hidden fields from a payload copy. */
  project<T extends { fields: Record<string, FieldValue> }>(module: string, record: T): T;
}

/** Profile module-view gate of ADR 0017 §4.1 for a record-store module name (MEP-1516). */
export function moduleViewAllowed(snapshot: AccessSnapshot, module: string): boolean {
  if (snapshot.profileKind === "administrator") return true;
  if (module === "Notes") return snapshot.permissions.features.notes.view === true;
  if (module === "Attachments") return snapshot.permissions.features.attachments.view === true;
  const name = profileModuleOf(catalogueNameOf(module));
  return isCatalogueModule(name) && can(snapshot, name, "view");
}

function userIdOf(value: FieldValue | undefined): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string")
    return value.id;
  return null;
}
const ownerOf = (fields: Readonly<Record<string, FieldValue>>) => userIdOf(fields.Owner);

/**
 * Resolves the level of a child record (Notes, Attachments) from its parent. `levelOf` is the
 * checker's own recursive level function; return `undefined` for modules that are not children.
 */
export type ChildLevelResolver = (
  module: string,
  fields: Readonly<Record<string, FieldValue>>,
  levelOf: (module: string, fields: Readonly<Record<string, FieldValue>>) => AccessLevel,
) => AccessLevel | undefined;

/** The territories in the values of a record as the record service returns it. */
export const recordTerritories = (
  module: string,
  fields: Readonly<Record<string, FieldValue>>,
): readonly string[] => {
  const value = isTerritoryModule(module) ? fields[territoryFieldOf(fields)] : undefined;
  return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
};

export type RecordAccessGrant = (
  module: string,
  fields: Readonly<Record<string, FieldValue>>,
  levelOf: (module: string, fields: Readonly<Record<string, FieldValue>>) => AccessLevel,
) => AccessLevel;

export function createRecordAccessChecker(
  snapshot: AccessSnapshot,
  resolveChild?: ChildLevelResolver,
  /** Adds the fields that would tell the value of a hidden one. */
  revealing?: (
    module: string,
    hiddenOf: (module: string) => ReadonlySet<string>,
    canView: (module: string) => boolean,
  ) => ReadonlySet<string>,
  /** Records of others that the viewer may read for their own work. */
  readable?: (module: string, id: string) => boolean,
  /** The territories that count for a stored record; a record that was read carries them itself. */
  territoriesOf: (
    module: string,
    fields: Readonly<Record<string, FieldValue>>,
  ) => readonly string[] = recordTerritories,
  /** The access that a place in the team of a deal gives the viewer (ADR 0049). */
  teamAccess: (
    module: string,
    fields: Readonly<Record<string, FieldValue>>,
  ) => AccessLevel | null = (module, fields) => listedAccess(module, fields, snapshot.userId),
  /** What a record gives beyond its owner, sharing and territories. */
  granted?: RecordAccessGrant,
): RecordAccessChecker {
  const hiddenCache = new Map<string, ReadonlySet<string>>();
  const readOnlyCache = new Map<string, ReadonlySet<string>>();
  const collect = (rawModule: string, mode: "hidden" | "read_only") => {
    const module = catalogueNameOf(rawModule);
    const found = new Set<string>();
    for (const field of [
      ...(snapshot.fieldAccess?.get(module)?.keys() ?? []),
      ...(snapshot.withheld?.get(module) ?? []),
    ])
      if (fieldAccess(snapshot, module, field) === mode) found.add(field);
    return found;
  };
  /** Whether nobody may read the record this way, or the one that a note or file belongs to. */
  const isHeld: RecordAccessChecker["visible"] = (module, fields) => {
    if (!snapshot.held?.size) return false;
    if (typeof fields.id === "string" && snapshot.held.get(module)?.has(fields.id)) return true;
    let held = false;
    resolveChild?.(module, fields, (parent, values) => {
      held ||= isHeld(parent, values);
      return "read_write_delete";
    });
    return held;
  };
  const level: RecordAccessChecker["level"] = (module, fields) =>
    isHeld(module, fields) ? "none" : ownLevel(module, fields);
  const ownLevel: RecordAccessChecker["level"] = (module, fields) =>
    levelOf(module, fields, teamAccess(module, fields));
  const levelOf = (
    module: string,
    fields: Readonly<Record<string, FieldValue>>,
    dealPlace: AccessLevel | null,
  ): AccessLevel => {
    if (snapshot.profileKind === "administrator") return "read_write_delete";
    const team = snapshot.teamModules?.get(module);
    // A request is followed by whoever made it, also after it got another owner.
    if (team?.requests) return userIdOf(fields.Created_By) === snapshot.userId ? "read" : "none";
    // Profile gate AND record level (ADR 0017 §1): a module the profile cannot view has no
    // readable record, on every path that reads through the record service (MEP-1516).
    if (!moduleViewAllowed(snapshot, module)) return "none";
    // Child modules (Notes, Attachments, ...) follow their parent record (ADR 0017 §4.3 item 5);
    // the parent's own module gate applies through `level` again.
    const child = resolveChild?.(module, fields, ownLevel);
    if (child) return child;
    // Never a full grant for a module outside the catalogue (MEP-1516).
    if (!isCatalogueModule(catalogueNameOf(module))) return "none";
    const own = maxLevel(
      recordLevel(
        snapshot,
        catalogueNameOf(module),
        ownerOf(fields),
        snapshot.territoryLevels?.size ? territoriesOf(module, fields) : undefined,
        dealPlace ?? undefined,
      ),
      granted?.(module, fields, level) ?? "none",
    );
    if (team) return own;
    return own === "none" && typeof fields.id === "string" && readable?.(module, fields.id)
      ? "read"
      : own;
  };
  const checker: RecordAccessChecker = {
    level,
    viewer: {
      userId: snapshot.userId,
      roleId: snapshot.roleId,
      profileId: snapshot.profileId,
      administrator: snapshot.profileKind === "administrator",
      managesViews:
        snapshot.profileKind === "administrator" || snapshot.permissions.tools.manageViews,
    },
    mayHandOver: (module, fields) =>
      levelAllows(level(module, fields), "edit") &&
      levelAllows(levelOf(module, fields, null), "edit"),
    visible: (module, fields) => level(module, fields) !== "none",
    assert(module, fields, operation) {
      const have = level(module, fields);
      // Who may see the record on the screen is told why it cannot be used here.
      if (have === "none" && ownLevel(module, fields) !== "none")
        throw new RecordLockedError(PROCESSING_STOPPED);
      if (have === "none")
        throw new NotFoundError(errorText("recordNotFound", "Record not found."));
      if (!levelAllows(have, operation)) throw new ForbiddenError(undefined, "permission_denied");
    },
    can: (module, action) => can(snapshot, catalogueNameOf(module), action),
    canView: (module) => moduleViewAllowed(snapshot, module),
    knows: (module) => !isClosedTeamModule(snapshot, module),
    configures: (module) => configures(snapshot, module),
    isTeamModule: (module) => snapshot.teamModules?.has(module) === true,
    childAllowed: (parentModule, action) =>
      snapshot.teamModules?.get(parentModule)?.actions.has(action) ?? true,
    appointment: (action) =>
      snapshot.profileKind === "administrator" ||
      snapshot.permissions.features.appointments[action],
    admin: (name) => snapshot.profileKind === "administrator" || snapshot.permissions.admin[name],
    tool(name, module) {
      if (snapshot.profileKind === "administrator") return true;
      return (snapshot.permissions.tools[name] as readonly string[]).includes(
        catalogueNameOf(module),
      );
    },
    managesTerritory: (id) =>
      snapshot.profileKind === "administrator" || snapshot.managedTerritoryIds?.has(id) === true,
    managesDealTeams:
      snapshot.profileKind === "administrator" || snapshot.permissions.tools.manageDealTeam,
    hiddenByProfile: (module) => collect(module, "hidden"),
    assertWrite(module, input, stored) {
      const hidden = checker.hiddenFields(module);
      const readOnly = checker.readOnlyFields(module);
      for (const [name, value] of Object.entries(input)) {
        if (hidden.has(name)) throw new ForbiddenError(undefined, "field_forbidden");
        if (readOnly.has(name) && !sameValue(value ?? null, stored?.[name] ?? null))
          throw new ForbiddenError(undefined, "field_forbidden");
      }
    },
    hiddenFields(module) {
      const cached = hiddenCache.get(module);
      if (cached) return cached;
      const set =
        revealing?.(
          module,
          (name) => collect(name, "hidden"),
          (name) => moduleViewAllowed(snapshot, name),
        ) ?? collect(module, "hidden");
      hiddenCache.set(module, set);
      return set;
    },
    readOnlyFields(module) {
      const cached = readOnlyCache.get(module);
      if (cached) return cached;
      const set = collect(module, "read_only");
      readOnlyCache.set(module, set);
      return set;
    },
    assertCriteria(module, criteria, sort, groupBy) {
      const hidden = checker.hiddenFields(module);
      if (hidden.size === 0) return;
      const used: string[] = [];
      const walk = (node: Criteria | undefined) => {
        if (!node) return;
        if ("group" in node) for (const child of node.group) walk(child);
        else used.push(node.field);
      };
      walk(criteria);
      if (sort) used.push(sort.field);
      if (groupBy) used.push(groupBy);
      if (used.some((name) => hidden.has(name)))
        throw new ForbiddenError(undefined, "field_forbidden");
    },
    project(module, record) {
      const hidden = checker.hiddenFields(module);
      const have = level(module, record.fields);
      // Absent `$access` means full access (administrators see exactly what they saw before).
      const $access = have === "none" || have === "read_write_delete" ? undefined : have;
      const fields =
        hidden.size === 0
          ? record.fields
          : Object.fromEntries(Object.entries(record.fields).filter(([name]) => !hidden.has(name)));
      return $access ? { ...record, fields, $access } : { ...record, fields };
    },
  };
  return checker;
}
