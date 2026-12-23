import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { type AccessLoader, adminPermitted } from "../../access-gate";
import { criteriaProblem } from "../../automation/validate";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordData } from "../contract";
import { isStored } from "../scoring";
import {
  type AssignmentThreshold,
  MAX_THRESHOLDS,
  type ThresholdCalendar,
  type ThresholdInput,
  type ThresholdUserStats,
  thresholdSchema,
} from "../thresholds";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import { sortRecords } from "./query";
import type { FixtureStore } from "./store";
import {
  type Overflow,
  overflowOf,
  permitOf,
  seededTallies,
  tallyKey,
  thresholdOf,
} from "./thresholds";

type Problems = Record<string, ErrorText[]>;

const TEXTS = {
  thresholdUsersMissing: "Choose at least one user.",
  thresholdCount: "Enter a whole number of at least 1.",
  thresholdAge: "Enter between 1 and 60 days.",
  thresholdSpan: "Enter a whole number from 1 to 1000.",
  thresholdAssignee: "Choose a default assignee.",
  thresholdAssigneeLimited:
    "The default assignee cannot have an assignment threshold in the same module.",
  thresholdUserTaken: "Some of these users already have an assignment threshold in this module.",
  thresholdUserIsAssignee: "Some of these users are the default assignee of this module.",
  thresholdMember: "Some of these people are no longer members of the organization.",
  thresholdCriteria: "Complete the conditions.",
  thresholdCalculated:
    "Formula and rollup fields and scores cannot be used here: they can change without the record.",
  thresholdOrder: "Choose a field that records can be sorted by.",
  thresholdModuleFixed: "The module of an assignment threshold cannot be changed.",
  thresholdLimit: "An organization can have at most 200 assignment thresholds.",
  thresholdMissing: "This assignment threshold no longer exists.",
  thresholdStale: "Somebody else changed this assignment threshold. Reload the page.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS) => errorText(key, TEXTS[key]);

function schemaProblems(issues: readonly z.core.$ZodIssue[]): Problems {
  const problems: Problems = {};
  for (const issue of issues) {
    const path = issue.path.map(String);
    const criteria = path.findIndex((part) => part === "criteria" || part === "exemption");
    const last = path.at(-1);
    const key =
      criteria >= 0
        ? "thresholdCriteria"
        : last === "max"
          ? "thresholdCount"
          : last === "ageDays"
            ? "thresholdAge"
            : last === "amount"
              ? "thresholdSpan"
              : last === "users" || last === "userIds"
                ? "thresholdUsersMissing"
                : last === "defaultAssigneeId"
                  ? "thresholdAssignee"
                  : "invalidChange";
    problems[(criteria >= 0 ? path.slice(0, criteria + 1) : path).join(".") || "threshold"] = [
      text(key),
    ];
  }
  return problems;
}

export interface ThresholdStats {
  users: readonly ThresholdUserStats[];
  /** Records that wait with the default assignee. */
  waiting: number;
}
export interface WaitingRecord {
  record: RecordData;
  overflow: Overflow;
}

/** Assignment thresholds of one organization (`admin.manageAutomation`). */
export class ThresholdService {
  constructor(
    private readonly context: OrgContext,
    private readonly options: {
      access?: AccessLoader;
      listMemberIds: () => Promise<readonly string[]>;
      calendar: () => Promise<ThresholdCalendar>;
      now?: () => Date;
    },
  ) {}

  private now = () => this.options.now?.() ?? new Date();

  private async open(): Promise<FixtureStore> {
    await openRecordStore(this.context, this.now);
    const store = readyStore(this.context, this.now);
    if (!store) throw new Error("Organization records are not open.");
    return store;
  }

  private async managed(): Promise<FixtureStore> {
    if (!(await adminPermitted(this.context, "manageAutomation", this.options.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    return this.open();
  }

  private fields(store: FixtureStore, module: string) {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    return new Map(
      metadata
        .readEffectiveSync(this.context.orgId, module)
        .fields.map((field) => [field.apiName, field]),
    );
  }

  /** The newest change first. */
  async list(): Promise<readonly AssignmentThreshold[]> {
    const store = await this.managed();
    return [...store.thresholds.values()].sort((a, b) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : 1,
    );
  }

  async get(id: string): Promise<AssignmentThreshold> {
    return existing(await this.managed(), id);
  }

  private parse(
    store: FixtureStore,
    input: unknown,
    members: readonly string[],
    id?: string,
  ): ThresholdInput {
    const result = thresholdSchema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const value = result.data;
    const problems: Problems = {};
    const add = (path: string, key: keyof typeof TEXTS) => {
      problems[path] ??= [text(key)];
    };
    const ids = value.users.map(({ userId }) => userId);
    const others = [...store.thresholds.values()].filter(
      (other) => other.id !== id && other.module === value.module,
    );
    if (new Set(ids).size !== ids.length) add("users", "invalidChange");
    if (ids.some((user) => !members.includes(user))) add("users", "thresholdMember");
    if (others.some((other) => other.users.some(({ userId }) => ids.includes(userId))))
      add("users", "thresholdUserTaken");
    if (others.some((other) => ids.includes(other.defaultAssigneeId)))
      add("users", "thresholdUserIsAssignee");
    if (!members.includes(value.defaultAssigneeId)) add("defaultAssigneeId", "thresholdMember");
    if (
      ids.includes(value.defaultAssigneeId) ||
      others.some((other) => other.users.some(({ userId }) => userId === value.defaultAssigneeId))
    )
      add("defaultAssigneeId", "thresholdAssigneeLimited");
    const fields = this.fields(store, value.module);
    const calculated = (name: string) => fields.has(name) && !isStored(fields.get(name));
    const check = (path: string, criteria: ThresholdInput["exemption"]) => {
      if (criteria?.rows.some(({ field }) => calculated(field))) add(path, "thresholdCalculated");
      else if (criteria && criteriaProblem(criteria, fields)) add(path, "thresholdCriteria");
    };
    check("backlog.criteria", value.backlog?.criteria ?? null);
    check("exemption", value.exemption);
    const { redistribution } = value;
    if (
      redistribution?.after.kind === "users" &&
      redistribution.after.userIds.some((user) => !members.includes(user))
    )
      add("redistribution.after", "thresholdMember");
    if (redistribution?.orderBy) {
      const { field, order } = redistribution.orderBy;
      if (calculated(field)) add("redistribution.orderBy", "thresholdCalculated");
      try {
        sortRecords([], { field, order }, fields);
      } catch {
        add("redistribution.orderBy", "thresholdOrder");
      }
    }
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return value;
  }

  /** Creates a threshold, or replaces `current` while it still has that revision. */
  async save(
    input: unknown,
    current?: { id: string; revision: number },
  ): Promise<AssignmentThreshold> {
    const store = await this.managed();
    const members = await this.options.listMemberIds();
    return this.unit(store, async () => {
      const before = current && existing(store, current.id);
      if (before && before.revision !== current.revision)
        throw new ConflictError(text("thresholdStale"));
      const value = this.parse(store, input, members, before?.id);
      if (before && before.module !== value.module)
        throw new ValidationError({ module: [text("thresholdModuleFixed")] });
      if (!before && store.thresholds.size >= MAX_THRESHOLDS)
        throw new ValidationError({ module: [text("thresholdLimit")] });
      const now = this.now();
      const stamp = now.toISOString();
      // The running period already counts what these people got before the threshold.
      store.tallies = seededTallies(
        store.tallies,
        value.module,
        value.users.map(({ userId }) => userId),
        store.modules.get(value.module)?.records.values() ?? [],
        now.getTime(),
      );
      return put(store, {
        ...value,
        id: before?.id ?? randomUUID(),
        revision: (before?.revision ?? 0) + 1,
        createdBy: before?.createdBy ?? this.context.userId,
        createdAt: before?.createdAt ?? stamp,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        checkedAt: before?.checkedAt ?? stamp,
        lastUserId: before?.lastUserId ?? null,
      });
    });
  }

  async setActive(id: string, active: boolean): Promise<AssignmentThreshold> {
    const store = await this.managed();
    return this.unit(store, async () => {
      const threshold = existing(store, id);
      if (threshold.active === active) return threshold;
      return put(store, {
        ...threshold,
        active,
        revision: threshold.revision + 1,
        updatedBy: this.context.userId,
        updatedAt: this.now().toISOString(),
      });
    });
  }

  /** Records that wait stay with the default assignee as ordinary records. */
  async remove(id: string): Promise<void> {
    const store = await this.managed();
    await this.unit(store, async () => {
      const { module, users } = existing(store, id);
      const thresholds = new Map(store.thresholds);
      thresholds.delete(id);
      store.thresholds = thresholds;
      const tallies = new Map(store.tallies);
      for (const { userId } of users)
        if (!thresholdOf(thresholds, module, userId)) tallies.delete(tallyKey(module, userId));
      store.tallies = tallies;
    });
  }

  async stats(id: string): Promise<ThresholdStats> {
    const store = await this.managed();
    const threshold = existing(store, id);
    const calendar = await this.options.calendar();
    const input = {
      tallies: store.tallies,
      records: store.modules.get(threshold.module)?.records ?? new Map(),
      fields: this.fields(store, threshold.module),
      now: this.now(),
      calendar,
    };
    return {
      users: threshold.users.map(({ userId }) => ({
        userId,
        ...permitOf(threshold, userId, input),
      })),
      waiting: waitingIn(store, threshold).length,
    };
  }

  /** For the server's own redistribution, which starts nothing a person did not set up. */
  async waiting(): Promise<
    readonly { threshold: AssignmentThreshold; records: readonly WaitingRecord[] }[]
  > {
    const store = await this.open();
    return [...store.thresholds.values()]
      .filter((threshold) => threshold.active && threshold.redistribution)
      .map((threshold) => {
        const found = waitingIn(store, threshold);
        const orderBy = threshold.redistribution?.orderBy;
        const longest = (a: WaitingRecord, b: WaitingRecord) =>
          a.overflow.at < b.overflow.at ? -1 : a.overflow.at > b.overflow.at ? 1 : 0;
        found.sort(longest);
        if (!orderBy) return { threshold, records: found };
        const byId = new Map(found.map((item) => [item.record.id, item]));
        try {
          const sorted = sortRecords(
            found.map(({ record }) => record),
            orderBy,
            this.fields(store, threshold.module),
          );
          return { threshold, records: sorted.flatMap(({ id }) => byId.get(id) ?? []) };
        } catch {
          // The field was deleted since.
          return { threshold, records: found };
        }
      });
  }

  /** Remembers a pass over the waiting records and whose turn it was. */
  async checked(id: string, at: Date, lastUserId: string | null): Promise<void> {
    const store = await this.open();
    await this.unit(store, async () => {
      const threshold = store.thresholds.get(id);
      if (threshold) put(store, { ...threshold, checkedAt: at.toISOString(), lastUserId });
    });
  }

  private unit<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return store.startUnit(work) ?? work();
  }
}

function waitingIn(store: FixtureStore, threshold: AssignmentThreshold): WaitingRecord[] {
  return [...(store.modules.get(threshold.module)?.records.values() ?? [])].flatMap((record) => {
    const overflow = overflowOf(record);
    return overflow?.thresholdId === threshold.id && overflow.holderId === record.fields.Owner
      ? [{ record, overflow }]
      : [];
  });
}

function existing(store: FixtureStore, id: string): AssignmentThreshold {
  const threshold = store.thresholds.get(id);
  if (!threshold) throw new NotFoundError(text("thresholdMissing"));
  return threshold;
}

function put(store: FixtureStore, threshold: AssignmentThreshold): AssignmentThreshold {
  store.thresholds = new Map(store.thresholds).set(threshold.id, threshold);
  return threshold;
}
