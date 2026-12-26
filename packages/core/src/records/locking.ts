import type { Criteria, FieldDefinition, ModuleApiName, RecordData, RecordId } from "./contract";

/** What a configuration can forbid on a locked record. */
export const LOCK_ACTIONS = [
  "edit",
  "delete",
  "tags",
  "convert",
  "change_owner",
  "send_email",
] as const;
export type LockAction = (typeof LOCK_ACTIONS)[number];
/** The actions a configuration of this module offers; only a lead is converted. */
export const lockActionsOf = (module: ModuleApiName): readonly LockAction[] =>
  LOCK_ACTIONS.filter((action) => action !== "convert" || module === "Leads");

export const MAX_LOCK_RULES = 5;
export const MAX_LOCK_FIELDS = 15;
export const MAX_LOCK_NAME = 100;
export const MAX_LOCK_REASON = 255;

/** Locks the records that meet the criteria; the name is shown on them. */
export interface LockRule {
  id: string;
  name: string;
  /** Field API names, as in a list filter. */
  criteria: Criteria;
}

/** One per module and organization. */
export interface LockingConfiguration {
  /** Members whose profile has the Lock permission lock single records. */
  manual: boolean;
  /** The rules lock records whenever they are written. Switched off, they wait. */
  automatic: boolean;
  rules: readonly LockRule[];
  /** Profiles a lock does not bind; empty means it binds everybody. */
  exemptProfiles: readonly string[];
  restrictedActions: readonly LockAction[];
  /** Fields that stay editable although `edit` is restricted. */
  editableFields: readonly string[];
}

/** What the settings page of a module starts from. */
export interface LockingSetup {
  /** Null for a module nobody configured. */
  configuration: LockingConfiguration | null;
  /** The actions and fields it can choose from. */
  actions: readonly LockAction[];
  fields: readonly string[];
}

/** A new rule carries no id yet. */
export interface LockingInput extends Omit<LockingConfiguration, "rules"> {
  rules: readonly (Omit<LockRule, "id"> & { id?: string })[];
  /** Also locks the stored records that meet a rule; otherwise they wait for their next write. */
  applyToExisting?: boolean;
}

/** Why and by whom a record is locked, stored beside the record under `<module>/<id>`. */
export type RecordLock = { time: string } & (
  | { source: "manual"; by: string; reason: string; importJobId?: string }
  | { source: "rule"; ruleId: string }
);

/** What the reader of a record learns about its lock. */
export interface RecordLockInfo {
  /** Whether the reader may lock the record by hand now. */
  canLock: boolean;
  lock: {
    /** `legacy` is a lock from before there was a configuration; it allows nothing. */
    source: "manual" | "rule" | "legacy";
    time: string | null;
    by: string | null;
    reason: string | null;
    rule: { name: string; criteria: Criteria | null } | null;
    canUnlock: boolean;
    /** What the lock forbids this reader; nothing for an exempt profile. */
    restrictedActions: readonly LockAction[];
    editableFields: readonly string[];
  } | null;
}

export interface RecordLockingService {
  /** Needs `admin.moduleCustomization`, like the changes. */
  setup(module: ModuleApiName): Promise<LockingSetup>;
  configure(module: ModuleApiName, input: LockingInput): Promise<LockingConfiguration>;
  /** Removes the configuration and unlocks every record of the module. */
  remove(module: ModuleApiName): Promise<void>;
  info(module: ModuleApiName, id: RecordId): Promise<RecordLockInfo>;
  lock(module: ModuleApiName, id: RecordId, reason: string): Promise<void>;
  /** For locks set by hand: who set it, or an administrator. A rule's lock ends with its criteria. */
  unlock(module: ModuleApiName, id: RecordId): Promise<void>;
  /** Refuses an action that is no write of the record, such as an email to it. */
  assertAllowed(module: ModuleApiName, id: RecordId, action: LockAction): Promise<void>;
}

/** The part of an organization's record state that belongs to locking. */
export interface LockState {
  /** By module; a module without an entry is not configured. */
  locking: ReadonlyMap<string, LockingConfiguration>;
  /** Why records are locked, by `lockKey`; also of records in the recycle bin. */
  locks: ReadonlyMap<string, RecordLock>;
}

export const lockKey = (module: string, id: string): string => `${module}/${id}`;

export const LOCK_FIELD = "Locked__s";
export const isLockable = (fields: readonly Pick<FieldDefinition, "apiName">[]): boolean =>
  fields.some((field) => field.apiName === LOCK_FIELD);

/** Whether a lock with this configuration lets a changed field through. */
export function staysEditable(
  config: Pick<LockingConfiguration, "restrictedActions" | "editableFields">,
  field: string,
): boolean {
  if (field === "Owner") return !config.restrictedActions.includes("change_owner");
  if (field === "Tag") return !config.restrictedActions.includes("tags");
  return !config.restrictedActions.includes("edit") || config.editableFields.includes(field);
}

/**
 * Whether the lock of a stored record keeps a member with this profile from taking it on to the
 * next step of its process: a step is an edit, whatever fields the lock leaves open.
 */
export function lockStopsTransition(
  { locking, locks }: LockState,
  module: string,
  record: RecordData,
  profileId: string | undefined,
): boolean {
  if (record.fields[LOCK_FIELD] !== true) return false;
  const config = locking.get(module);
  if (!config || !locks.has(lockKey(module, record.id))) return true;
  return config.restrictedActions.includes("edit") && !isExempt(config, profileId);
}

export const isExempt = (
  config: Pick<LockingConfiguration, "exemptProfiles"> | undefined,
  profileId: string | undefined,
): boolean => profileId !== undefined && config?.exemptProfiles.includes(profileId) === true;
