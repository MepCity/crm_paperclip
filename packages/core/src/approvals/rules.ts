import type { RecordWriteEvent } from "../records/write-observer";
import { matchesCondition } from "./criteria";
import type { ApprovalProcess, ApprovalRule, RuleSnapshot } from "./types";

export function legacyRule(
  process: Pick<ApprovalProcess, "id" | "criteria" | "steps" | "onApprove" | "onReject">,
): ApprovalRule {
  return {
    id: process.id,
    criteria: process.criteria,
    steps: process.steps,
    flow: "sequential",
    approverEdit: { kind: "all" },
    editRejected: true,
    rejectionScope: "all",
    onApprove: process.onApprove,
    onReject: process.onReject,
    legacy: true,
  };
}

export function matchingProcess(
  processes: readonly ApprovalProcess[],
  event: RecordWriteEvent,
  decided: readonly string[],
  timeZone?: string,
): { process: ApprovalProcess; snapshot: RuleSnapshot | null } | undefined {
  for (const process of processes) {
    if (
      process.module !== event.module ||
      decided.includes(process.id) ||
      (process.trigger !== "create_or_edit" &&
        (process.trigger === "create") !== (event.kind === "create"))
    )
      continue;
    const rules = process.rules ?? [legacyRule(process)];
    const index = rules.findIndex(({ criteria }) =>
      matchesCondition(event.record.fields, criteria, timeZone),
    );
    const rule = rules[index];
    if (rule)
      return {
        process,
        snapshot: process.kind === "approval" ? snapshotRule(process, rule, index + 1) : null,
      };
  }
}

export function snapshotRule(
  process: Pick<ApprovalProcess, "name">,
  rule: ApprovalRule,
  position: number,
): RuleSnapshot {
  return structuredClone({ ...rule, position, processName: process.name });
}

export function initialStages(rule: ApprovalRule, from = 1): number[] {
  return rule.flow === "sequential"
    ? [from]
    : rule.steps.slice(from - 1).map((_, index) => from + index);
}

export function advanceStages(
  rule: ApprovalRule,
  open: readonly number[],
  approved: number,
): number[] {
  if (rule.flow === "any") return [];
  if (rule.flow === "parallel") return open.filter((step) => step !== approved);
  return approved < rule.steps.length ? [approved + 1] : [];
}

/** For an any-stage rule, decide an empty stage before assigning stages it would close. */
export function stageOpeningOrder(
  flow: ApprovalRule["flow"],
  stages: readonly number[],
  assignments: ReadonlyMap<number, readonly string[]>,
): number[] {
  if (flow !== "any") return [...stages];
  const automatic = stages.find((stage) => !assignments.get(stage)?.length);
  return automatic === undefined ? [...stages] : [automatic];
}

/** Zero ends the request, and null means the requested return is invalid. */
export function rejectionTarget(rule: ApprovalRule, step: number, chosen?: number): number | null {
  if (rule.rejectionScope === "all") return chosen === undefined ? 0 : null;
  if (rule.rejectionScope === "current") return chosen === undefined ? step - 1 : null;
  return chosen !== undefined && chosen >= 0 && chosen < step ? chosen : null;
}

/** The lock only grants editing. Normal record and field permissions still apply. */
export function mayEditApproval(
  rule: Pick<ApprovalRule, "approverEdit" | "editRejected"> | null,
  status: "pending" | "rejected",
  admin: boolean,
  approver: boolean,
  fields?: readonly string[],
): boolean {
  if (admin) return true;
  if (status === "rejected") return rule?.editRejected ?? true;
  if (!approver || rule?.approverEdit.kind === "off") return false;
  const policy = rule?.approverEdit;
  return (
    policy?.kind !== "fields" || (fields?.every((field) => policy.fields.includes(field)) ?? false)
  );
}
