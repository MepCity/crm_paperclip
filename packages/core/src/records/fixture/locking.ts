import { randomUUID } from "node:crypto";
import { assertRuleCriteria } from "../../customization/resolver";
import type { CustomizationField } from "../../customization/types";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  RecordLockedError,
  ValidationError,
} from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldDefinition, RecordData, RecordInput } from "../contract";
import type { HistoryEventKind } from "../history";
import {
  isExempt,
  isLockable,
  LOCK_FIELD,
  type LockAction,
  type LockingConfiguration,
  type LockingInput,
  type LockRule,
  type LockState,
  lockActionsOf,
  lockKey,
  MAX_LOCK_FIELDS,
  MAX_LOCK_NAME,
  MAX_LOCK_REASON,
  MAX_LOCK_RULES,
  type RecordLock,
  type RecordLockingService,
  staysEditable,
} from "../locking";
import { sameValue } from "../same-value";
import { changedField, criteriaFields } from "../validation-rules";
import type { FixtureHistoryOperation } from "./history-write";
import type { FixtureModuleStore } from "./hooks";
import { type CriteriaRuntime, matches } from "./query";
import { leftBin } from "./recycle-bin";
import { changedKeys } from "./versioned-map";

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Locks = ReadonlyMap<string, RecordLock>;

/** What a write does to a record, as far as a lock is concerned. */
export type LockedWrite =
  | "update"
  | "delete"
  | "convert"
  | "tags"
  | "link"
  | "merge"
  | "transition";

/** A record that a commit locked or unlocked, for its timeline. */
export interface LockChange {
  module: string;
  id: string;
  kind: Extract<HistoryEventKind, "record_locked" | "record_unlocked">;
  payload: { source: string; reason?: string; rule?: string };
}

interface Dependencies {
  ctx: OrgContext;
  now: () => Date;
  state: LockState & { modules: Map<string, FixtureModuleStore> };
  moduleStore: (module: string) => FixtureModuleStore;
  /** The fields of a module; refuses an unknown one. */
  fields: (module: string) => readonly FieldDefinition[];
  /** Fields only the system writes. */
  managed: (module: string) => ReadonlySet<string>;
  record: (module: string, id: string) => RecordData;
  /** The record as criteria read it. */
  read: (module: string, record: RecordData, now: Date) => RecordData;
  runtime: (now: Date) => CriteriaRuntime;
  access: () => Promise<RecordAccessChecker | undefined>;
  /** The checker `access` has loaded; absent for a system actor. */
  loaded: () => RecordAccessChecker | undefined;
  assertLevel: (module: string, id: string, operation: "read" | "edit") => Promise<void>;
  /** Automation and other system work goes on whatever is locked, as in the reference. */
  unbound: boolean;
  /** Whether a member acts; forms, portals and automation lock nothing by hand. */
  member: boolean;
  profileIds?: (() => Promise<readonly string[]>) | undefined;
  atomic: <T>(operation: FixtureHistoryOperation, write: () => T) => T | Promise<T>;
}

/**
 * Never offered as open fields: the owner and the tags have actions of their own, the layout and
 * the pipeline decide what the record is.
 */
const FIXED_FIELDS: ReadonlySet<string> = new Set(["Layout", "Pipeline", "Owner", "Tag"]);

/** A write of the configuration, which settles its locks itself. */
const CONFIGURING = "lock_configuration";
/** Commits that change locks and nothing else of a record. */
export const LOCK_MECHANISMS: ReadonlySet<string> = new Set(["lock", CONFIGURING]);

const withFlag = (record: RecordData, locked: boolean): RecordData => ({
  ...record,
  fields: { ...record.fields, [LOCK_FIELD]: locked },
});
const byName = (fields: readonly FieldDefinition[]) =>
  new Map(fields.map((field) => [field.apiName, field]));
const invalid = (field: string, text: ErrorText) => new ValidationError({ [field]: [text] }, text);

export function fixtureRecordLocking(deps: Dependencies): RecordLockingService & {
  /** Refuses a write that the record's lock forbids; the record is known to be locked. */
  assertWrite(module: string, record: RecordData, write: LockedWrite, input?: RecordInput): void;
  /** Whether the lock was set under a configuration, unlike the ones from before there was any. */
  configured(module: string, id: string): boolean;
  canImportLock(module: string): Promise<boolean>;
  setManualLock(
    module: string,
    record: RecordData,
    reason: string,
    importJobId?: string,
  ): RecordData;
  ownsImportLock(module: string, id: string, jobId: string): boolean;
  /** Brings the locks of everything this commit wrote up to date. */
  settle(before: { modules: Modules; locks: Locks }, mechanism: string): LockChange[];
} {
  const { state } = deps;
  const isAdministrator = () =>
    deps.loaded()?.viewer.administrator ??
    (deps.unbound || (deps.member && deps.ctx.role === "admin"));
  const exempt = (config: LockingConfiguration | undefined) =>
    deps.unbound || isExempt(config, deps.loaded()?.viewer.profileId);
  const assertLockable = (module: string) => {
    if (!isLockable(deps.fields(module)))
      throw new NotFoundError(
        errorText("moduleNotLockable", "Records of this module cannot be locked."),
      );
  };
  const assertCustomizer = async (module: string) => {
    const access = await deps.access();
    if (access ? !access.configures(module) : !isAdministrator())
      throw new ForbiddenError(undefined, "permission_denied");
  };

  /** The first rule a record meets, with the module's work done once for many records. */
  const matcher = (module: string, config: LockingConfiguration | undefined) => {
    const rules = config?.automatic ? config.rules : [];
    const fields = byName(deps.fields(module));
    const now = deps.now();
    const runtime = deps.runtime(now);
    // A criterion on a field that is gone would match every record.
    const known = rules.filter((rule) =>
      criteriaFields(rule.criteria).every((name) => fields.has(name)),
    );
    return (record: RecordData, preferred?: string): LockRule | undefined => {
      if (!known.length) return undefined;
      const read = deps.read(module, record, now);
      const meets = (rule: LockRule) => matches(read, rule.criteria, runtime, fields);
      const current = known.find((rule) => rule.id === preferred);
      return current && meets(current) ? current : known.find(meets);
    };
  };
  /** The lock a stored record should have now. `undefined`: leave it as it is. */
  const lockFor = (
    record: RecordData,
    lock: RecordLock | undefined,
    match: ReturnType<typeof matcher>,
    time: string,
  ): RecordLock | null | undefined => {
    if (lock?.source === "manual") return undefined;
    // Locked before there was a configuration: no rule may weaken that.
    if (!lock && record.fields[LOCK_FIELD] === true) return undefined;
    const rule = match(record, lock?.ruleId);
    if (rule?.id === lock?.ruleId) return undefined;
    return rule ? { source: "rule", ruleId: rule.id, time } : null;
  };
  /** Changes of the lock list, applied to the state at once at the end. */
  const lockWriter = () => {
    let next: Map<string, RecordLock> | undefined;
    return {
      put(key: string, lock: RecordLock | null) {
        next ??= new Map(state.locks);
        if (lock) next.set(key, lock);
        else next.delete(key);
      },
      commit() {
        if (next) state.locks = next;
      },
    };
  };

  const described = (
    lock: RecordLock,
    config: LockingConfiguration | undefined,
  ): LockChange["payload"] =>
    lock.source === "manual"
      ? { source: "manual", reason: lock.reason }
      : {
          source: "rule",
          rule: config?.rules.find((rule) => rule.id === lock.ruleId)?.name ?? "",
        };

  const assertWrite = (
    module: string,
    record: RecordData,
    write: LockedWrite,
    input: RecordInput = {},
  ) => {
    const config = state.locking.get(module);
    if (!state.locks.has(lockKey(module, record.id)) || !config)
      throw new RecordLockedError(
        write === "delete"
          ? errorText("recordLockedDelete", "cannot delete record that is not approved yet")
          : errorText("recordLocked", "Cannot update record that is not approved yet"),
      );
    // Joining a record to a list leaves the record itself alone.
    if (write === "link" || exempt(config)) return;
    if (write === "update") {
      const refused = Object.keys(input).some(
        (name) => changedField(record.fields, input, name) && !staysEditable(config, name),
      );
      if (refused)
        throw new RecordLockedError(
          errorText(
            "recordLockedFields",
            "This record is locked. Only the fields its lock leaves open can be changed.",
          ),
        );
      return;
    }
    // A merge edits one record and deletes the others.
    if (
      write !== "merge" &&
      !config.restrictedActions.includes(write === "transition" ? "edit" : write)
    )
      return;
    throw new RecordLockedError(
      errorText("recordLockedAction", "This record is locked, so this action is not possible."),
    );
  };

  /** Fields that may stay editable on a locked record. */
  const openable = (module: string): ReadonlySet<string> => {
    const managed = deps.managed(module);
    return new Set(
      deps
        .fields(module)
        .filter(
          ({ apiName, readOnly, dataType }) =>
            !readOnly &&
            dataType !== "subform" &&
            !managed.has(apiName) &&
            !FIXED_FIELDS.has(apiName),
        )
        .map(({ apiName }) => apiName),
    );
  };
  const checkedInput = async (
    module: string,
    input: LockingInput,
    stored: LockingConfiguration | undefined,
  ): Promise<LockingConfiguration> => {
    const fields = byName(deps.fields(module));
    // A rule about the lock itself would never settle.
    fields.delete(LOCK_FIELD);
    if (!input.manual && !input.automatic)
      throw invalid(
        "manual",
        errorText("lockMethodMissing", "Choose at least one way to lock records."),
      );
    if (input.automatic && !input.rules.length)
      throw invalid("rules", errorText("lockRuleMissing", "Add a rule for automatic locking."));
    if (input.rules.length > MAX_LOCK_RULES)
      throw invalid(
        "rules",
        errorText("ruleLimit", `A module can have at most ${MAX_LOCK_RULES} of these rules.`, {
          max: String(MAX_LOCK_RULES),
        }),
      );
    const names = new Set<string>();
    const rules = input.rules.map((rule) => {
      const name = rule.name.trim();
      if (!name || name.length > MAX_LOCK_NAME)
        throw invalid(
          "rules",
          errorText(
            "lockRuleName",
            `Give every rule a name of up to ${MAX_LOCK_NAME} characters.`,
            {
              max: String(MAX_LOCK_NAME),
            },
          ),
        );
      if (names.has(foldCase(name)))
        throw invalid("rules", errorText("lockRuleNameTaken", "Two rules have the same name."));
      names.add(foldCase(name));
      assertRuleCriteria(
        rule.criteria,
        fields as unknown as ReadonlyMap<string, CustomizationField>,
      );
      const known = stored?.rules.some(({ id }) => id === rule.id);
      return { id: known && rule.id ? rule.id : randomUUID(), name, criteria: rule.criteria };
    });
    if (new Set(rules.map(({ id }) => id)).size !== rules.length)
      throw invalid("rules", errorText("lockRuleNameTaken", "Two rules have the same name."));
    const access = await deps.access();
    for (const { criteria } of rules) access?.assertCriteria(module, criteria);
    const offered = lockActionsOf(module);
    if (
      !input.restrictedActions.length ||
      !input.restrictedActions.every((a) => offered.includes(a))
    )
      throw invalid(
        "restrictedActions",
        errorText("lockActionMissing", "Choose at least one action to restrict."),
      );
    const editable = [...new Set(input.editableFields)];
    if (editable.length > MAX_LOCK_FIELDS)
      throw invalid(
        "editableFields",
        errorText("lockFieldLimit", `At most ${MAX_LOCK_FIELDS} fields can stay editable.`, {
          max: String(MAX_LOCK_FIELDS),
        }),
      );
    const open = openable(module);
    if (editable.some((name) => !open.has(name)))
      throw invalid(
        "editableFields",
        errorText("lockFieldUnusable", "A chosen field cannot stay editable on a locked record."),
      );
    const profiles = [...new Set(input.exemptProfiles)];
    if (profiles.length && deps.profileIds) {
      const known = new Set(await deps.profileIds());
      if (profiles.some((id) => !known.has(id)))
        throw invalid(
          "exemptProfiles",
          errorText("lockProfileUnknown", "A chosen profile no longer exists."),
        );
    }
    return {
      manual: input.manual,
      automatic: input.automatic,
      rules,
      exemptProfiles: profiles,
      restrictedActions: offered.filter((action) => input.restrictedActions.includes(action)),
      editableFields: editable,
    };
  };

  /** Refuses a reader or an actor that may not lock records of this module by hand. */
  const mayLock = (module: string) => {
    const access = deps.loaded();
    if (!deps.member || !access) return deps.member && isAdministrator();
    return access.can(module, "edit") && access.tool("lock", module);
  };

  const setManualLock = (
    module: string,
    record: RecordData,
    reason: string,
    importJobId?: string,
  ): RecordData => {
    assertLockable(module);
    if (!mayLock(module)) throw new ForbiddenError(undefined, "permission_denied");
    if (!state.locking.get(module)?.manual)
      throw new ConflictError(
        errorText("manualLockOff", "Records of this module cannot be locked by hand."),
      );
    if (record.fields.Converted__s === true)
      throw new ConflictError(
        errorText("leadConverted", "This lead is converted and can no longer be changed."),
      );
    if (record.fields[LOCK_FIELD] === true)
      throw new ConflictError(errorText("alreadyLocked", "This record is already locked."));
    state.locks = new Map(state.locks).set(lockKey(module, record.id), {
      source: "manual",
      by: deps.ctx.userId,
      reason,
      time: deps.now().toISOString(),
      ...(importJobId ? { importJobId } : {}),
    });
    const locked = withFlag(record, true);
    deps.moduleStore(module).records.set(record.id, locked);
    return locked;
  };

  const mayUnlock = (module: string, lock: RecordLock | undefined) => {
    if (!deps.member) return false;
    if (!lock) return isAdministrator();
    return (
      lock.source === "manual" &&
      (isAdministrator() || (lock.by === deps.ctx.userId && mayLock(module)))
    );
  };

  return {
    assertWrite,
    setManualLock,
    async canImportLock(module) {
      const access = await deps.access();
      return (
        isLockable(deps.fields(module)) &&
        state.locking.get(module)?.manual === true &&
        !access?.hiddenFields(module).has(LOCK_FIELD) &&
        mayLock(module)
      );
    },
    ownsImportLock(module, id, jobId) {
      const lock = state.locks.get(lockKey(module, id));
      return lock?.source === "manual" && lock.importJobId === jobId;
    },
    configured: (module, id) => state.locks.has(lockKey(module, id)),
    settle(before, mechanism) {
      const changes: LockChange[] = [];
      if (mechanism === CONFIGURING) return changes;
      const writer = lockWriter();
      const time = deps.now().toISOString();
      for (const [module, current] of state.modules) {
        const prior = before.modules.get(module);
        const config = state.locking.get(module);
        if (prior === current || (!config && mechanism !== "lock")) continue;
        const match = matcher(module, config);
        for (const id of changedKeys(prior?.records, current.records) ?? current.records.keys()) {
          const record = current.records.get(id);
          const old = prior?.records.get(id);
          if (!record || old === record) continue;
          if (old && sameValue(old, record)) {
            // Only copied for a hook; the later passes compare by identity again.
            current.records.set(id, old);
            continue;
          }
          const key = lockKey(module, id);
          const lock = state.locks.get(key);
          const next = lockFor(record, lock, match, time);
          const now = next === undefined ? lock : (next ?? undefined);
          if (next !== undefined) {
            writer.put(key, next);
            current.records.set(id, withFlag(record, next !== null));
          } else if (lock && record.fields[LOCK_FIELD] !== true)
            current.records.set(id, withFlag(record, true));
          const was = before.locks.get(key);
          if (now && now !== was)
            changes.push({ module, id, kind: "record_locked", payload: described(now, config) });
          else if (!now && (was || (old?.fields[LOCK_FIELD] === true && mechanism === "lock")))
            changes.push({
              module,
              id,
              kind: "record_unlocked",
              payload: { source: was?.source ?? "manual" },
            });
        }
        // A purged record takes its lock along, and so does one whose creation is taken back.
        const gone = [
          ...leftBin(prior, current),
          ...(mechanism === "rollback" ? (prior?.records.keys() ?? []) : []),
        ];
        for (const id of gone)
          if (
            state.locks.has(lockKey(module, id)) &&
            !current.records.has(id) &&
            !current.deletedRecords?.has(id)
          )
            writer.put(lockKey(module, id), null);
      }
      writer.commit();
      return changes;
    },
    async setup(module) {
      await assertCustomizer(module);
      assertLockable(module);
      const config = state.locking.get(module);
      const open = openable(module);
      return structuredClone({
        configuration: config
          ? { ...config, editableFields: config.editableFields.filter((name) => open.has(name)) }
          : null,
        actions: lockActionsOf(module),
        fields: [...open],
      });
    },
    async configure(module, input) {
      await assertCustomizer(module);
      assertLockable(module);
      const config = await checkedInput(module, input, state.locking.get(module));
      return deps.atomic({ module, mechanism: CONFIGURING }, () => {
        state.locking = new Map(state.locking).set(module, config);
        const match = matcher(module, config);
        const writer = lockWriter();
        const time = deps.now().toISOString();
        let records: Map<string, RecordData> | undefined;
        for (const [id, record] of state.modules.get(module)?.records ?? []) {
          const key = lockKey(module, id);
          const lock = state.locks.get(key);
          // Without the checkbox only the locks of the rules are looked at again.
          if (!lock && !input.applyToExisting) continue;
          const next = lockFor(record, lock, match, time);
          if (next === undefined) continue;
          records ??= deps.moduleStore(module).records;
          writer.put(key, next);
          records.set(id, withFlag(record, next !== null));
        }
        writer.commit();
        return structuredClone(config);
      });
    },
    async remove(module) {
      await assertCustomizer(module);
      assertLockable(module);
      await deps.atomic({ module, mechanism: CONFIGURING }, () => {
        const next = new Map(state.locking);
        if (!next.delete(module)) return;
        state.locking = next;
        const ids = [...state.locks.keys()].flatMap((key) =>
          key.startsWith(`${module}/`) ? [key.slice(module.length + 1)] : [],
        );
        if (!ids.length) return;
        const store = deps.moduleStore(module);
        const writer = lockWriter();
        const deleted = store.deletedRecords && new Map(store.deletedRecords);
        for (const id of ids) {
          writer.put(lockKey(module, id), null);
          for (const rows of [store.records, deleted]) {
            const record = rows?.get(id);
            if (record) rows?.set(id, withFlag(record, false));
          }
        }
        if (deleted) store.deletedRecords = deleted;
        writer.commit();
      });
    },
    async info(module, id) {
      const access = await deps.access();
      const fields = deps.fields(module);
      const record = deps.record(module, id);
      await deps.assertLevel(module, id, "read");
      if (!isLockable(fields)) return { canLock: false, lock: null };
      const config = state.locking.get(module);
      const lock = state.locks.get(lockKey(module, id));
      const editable = access?.level(module, record.fields);
      const mayEdit = editable === undefined || editable.startsWith("read_write");
      if (record.fields[LOCK_FIELD] !== true)
        return {
          canLock:
            config?.manual === true &&
            mayEdit &&
            record.fields.Converted__s !== true &&
            mayLock(module),
          lock: null,
        };
      const hidden = access?.hiddenFields(module);
      const rule =
        lock?.source === "rule" ? config?.rules.find(({ id }) => id === lock.ruleId) : undefined;
      const free = lock !== undefined && exempt(config);
      return structuredClone({
        canLock: false,
        lock: {
          source: lock?.source ?? "legacy",
          time: lock?.time ?? null,
          by: lock?.source === "manual" ? lock.by : null,
          reason: lock?.source === "manual" ? lock.reason : null,
          rule: rule
            ? {
                name: rule.name,
                criteria: criteriaFields(rule.criteria).some((name) => hidden?.has(name))
                  ? null
                  : rule.criteria,
              }
            : null,
          canUnlock: mayEdit && mayUnlock(module, lock),
          restrictedActions: free
            ? []
            : lock && config
              ? config.restrictedActions
              : lockActionsOf(module),
          editableFields:
            lock && config ? config.editableFields.filter((name) => !hidden?.has(name)) : [],
        },
      });
    },
    async lock(module, id, rawReason) {
      await deps.access();
      assertLockable(module);
      deps.record(module, id);
      await deps.assertLevel(module, id, "edit");
      if (!mayLock(module)) throw new ForbiddenError(undefined, "permission_denied");
      const reason = rawReason.trim();
      if (!reason || reason.length > MAX_LOCK_REASON)
        throw invalid(
          "reason",
          errorText("lockReason", `Enter a reason of up to ${MAX_LOCK_REASON} characters.`, {
            max: String(MAX_LOCK_REASON),
          }),
        );
      await deps.atomic({ module, mechanism: "lock" }, () => {
        setManualLock(module, deps.record(module, id), reason);
      });
    },
    async unlock(module, id) {
      await deps.access();
      assertLockable(module);
      deps.record(module, id);
      await deps.assertLevel(module, id, "edit");
      await deps.atomic({ module, mechanism: "lock" }, () => {
        const record = deps.record(module, id);
        // Somebody else was faster; the result is what was asked for.
        if (record.fields[LOCK_FIELD] !== true) return;
        const key = lockKey(module, id);
        const lock = state.locks.get(key);
        if (lock?.source === "rule")
          throw new ConflictError(
            errorText(
              "ruleLockStays",
              "A rule locked this record. It is unlocked when it no longer meets the rule.",
            ),
          );
        if (!mayUnlock(module, lock))
          throw new ForbiddenError(
            errorText(
              "unlockForbidden",
              "Only the person who locked this record or an administrator can unlock it.",
            ),
            "permission_denied",
          );
        const next = new Map(state.locks);
        next.delete(key);
        state.locks = next;
        deps.moduleStore(module).records.set(id, withFlag(record, false));
      });
    },
    async assertAllowed(module, id, action: LockAction) {
      await deps.access();
      const record = deps.record(module, id);
      await deps.assertLevel(module, id, "read");
      if (record.fields[LOCK_FIELD] !== true) return;
      const config = state.locking.get(module);
      // Locks from before the configuration never stopped anything but writes.
      if (!state.locks.has(lockKey(module, id)) || exempt(config)) return;
      if (!config?.restrictedActions.includes(action)) return;
      throw new RecordLockedError(
        errorText("recordLockedAction", "This record is locked, so this action is not possible."),
      );
    },
  };
}
