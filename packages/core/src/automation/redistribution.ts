import { ConflictError, isAppError } from "../errors";
import type { FieldDefinition, FieldValue, RecordService } from "../records/contract";
import type { ThresholdService, WaitingRecord } from "../records/fixture/threshold-service";
import type { AssignmentThreshold, ThresholdCalendar } from "../records/thresholds";
import type { AssignmentPick } from "./assignment";
import { spanEnd, type WorkDays } from "./time";

/** More people than this in one assignment rule are not all tried for one record. */
const MAX_TRIES = 50;

export interface RedistributionDeps {
  thresholds: Pick<ThresholdService, "waiting" | "checked">;
  /** Writes as the system; workflow rules hear of the new owner. */
  records: Pick<RecordService, "get" | "update" | "getModule">;
  calendar: ThresholdCalendar;
  workDays: WorkDays;
  members: readonly string[];
  pick(
    module: string,
    ruleId: string,
    fields: Readonly<Record<string, FieldValue>>,
    definitions: readonly FieldDefinition[],
  ): Promise<AssignmentPick | null>;
  now(): Date;
}

/**
 * Offers the records that wait with a default assignee again. Within the limits they go to the
 * person first meant or to whom the assignment rule names next; after the longest time the limits
 * no longer count. Returns how many records found a new owner.
 */
export async function redistribute(deps: RedistributionDeps): Promise<number> {
  const { calendar, workDays, members } = deps;
  let moved = 0;
  for (const { threshold, records } of await deps.thresholds.waiting()) {
    const plan = threshold.redistribution;
    if (!plan) continue;
    const now = deps.now();
    const due = spanEnd(Date.parse(threshold.checkedAt), plan.every, calendar.timeZone, workDays);
    if (due > now.getTime()) continue;
    let last = threshold.lastUserId;
    const definitions = records.length
      ? (await deps.records.getModule(threshold.module)).fields
      : [];
    for (const waiting of records) {
      const step = { deps, threshold, waiting, definitions };
      const late =
        spanEnd(Date.parse(waiting.overflow.at), plan.longest, calendar.timeZone, workDays) <=
        now.getTime();
      if (!late) {
        if (plan.to === "user" ? await toUser(step) : await toRule(step, true)) moved++;
        continue;
      }
      if (plan.after.kind === "rule") {
        if (await toRule(step, false)) moved++;
        continue;
      }
      const people = plan.after.userIds.filter((id) => members.includes(id));
      const next = people[(people.indexOf(last ?? "") + 1) % people.length];
      if (next && (await give(step, next)) === "given") {
        last = next;
        moved++;
      }
    }
    await deps.thresholds.checked(threshold.id, now, last);
  }
  return moved;
}

interface Step {
  deps: RedistributionDeps;
  threshold: AssignmentThreshold;
  waiting: WaitingRecord;
  definitions: readonly FieldDefinition[];
}

/** `full` when the person is over the limit, `stuck` when the record cannot be changed now. */
async function give(
  { deps, threshold, waiting }: Step,
  userId: string,
  strict?: { ruleId: string },
): Promise<"given" | "full" | "stuck"> {
  try {
    await deps.records.update(
      threshold.module,
      waiting.record.id,
      { Owner: userId },
      strict && {
        assignment: { ...strict, channel: "rule", calendar: deps.calendar, strict: true },
      },
    );
    return "given";
  } catch (error) {
    if (strict && error instanceof ConflictError && error.messageKey === "thresholdReached")
      return "full";
    // Locked, deleted or refused by a rule: the next pass tries again.
    if (isAppError(error)) return "stuck";
    throw error;
  }
}

async function toUser(step: Step): Promise<boolean> {
  const { userId, ruleId } = step.waiting.overflow;
  return step.deps.members.includes(userId) && (await give(step, userId, { ruleId })) === "given";
}

/** The rule's people in their turn; within the limits the first one with room gets the record. */
async function toRule(step: Step, within: boolean): Promise<boolean> {
  const { deps, threshold, waiting, definitions } = step;
  const { ruleId } = waiting.overflow;
  const tried = new Set<string>();
  // The rule may ask for a score or a formula, which the stored record does not hold.
  const fields = await deps.records.get(threshold.module, waiting.record.id).then(
    (record) => record.fields,
    (error: unknown) => {
      if (isAppError(error)) return null;
      throw error;
    },
  );
  if (!fields) return false;
  while (tried.size < MAX_TRIES) {
    const pick = await deps.pick(threshold.module, ruleId, fields, definitions);
    if (!pick) return false;
    if (tried.has(pick.userId)) {
      await pick.release();
      return false;
    }
    tried.add(pick.userId);
    // The default assignee holds the record already.
    if (pick.userId === waiting.overflow.holderId) continue;
    const outcome = await give(step, pick.userId, within ? { ruleId } : undefined);
    if (outcome === "given") return true;
    if (outcome === "stuck") {
      await pick.release();
      return false;
    }
  }
  return false;
}
