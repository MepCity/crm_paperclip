import { sql } from "drizzle-orm";
import { exactOrNull, iso, isoOrNull, type Row } from "../approvals/shared";
import type {
  AutomationRun,
  RunAction,
  RunReason,
  RunStatus,
  RunTrigger,
  StoredAction,
  StoredAssignmentRule,
  StoredWorkflowRule,
} from "./model";

const stored = (row: Row) => ({
  id: String(row.id),
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});

export const workflowRow = (row: Row): StoredWorkflowRule => ({
  ...stored(row),
  module: row.module as StoredWorkflowRule["module"],
  name: String(row.name),
  description: String(row.description),
  active: row.active === true,
  position: Number(row.position),
  trigger: row.trigger as StoredWorkflowRule["trigger"],
  branches: row.branches as StoredWorkflowRule["branches"],
});

export const assignmentRow = (row: Row): StoredAssignmentRule => ({
  ...stored(row),
  module: row.module as StoredAssignmentRule["module"],
  name: String(row.name),
  description: String(row.description),
  active: row.active === true,
  entries: row.entries as StoredAssignmentRule["entries"],
  defaultOwnerId: row.default_owner ? String(row.default_owner) : null,
});

export const actionRow = (row: Row): StoredAction => ({
  ...stored(row),
  module: row.module as StoredAction["module"],
  name: String(row.name),
  description: String(row.description),
  action: row.config as StoredAction["action"],
});

/** A run with what only the engine needs. */
export interface StoredRun extends AutomationRun {
  actions: RunAction[];
  approvalRequestId: string | null;
  snapshot: Record<string, unknown> | null;
  scheduledId: string | null;
  actorUserId: string;
  rootId: string;
  path: string[];
  /** When what started it happened, by the clock of the database; null when nobody knows. */
  askedAt: string | null;
}

/** The moment of `asked_at`: now where the observer hears of a write at once. */
export const askedSql = (askedAt: string | null | undefined) =>
  askedAt === undefined ? sql`clock_timestamp()` : sql`${askedAt}::timestamptz`;

/** When the run asks for what it does: at its own time, or when what started it happened. */
export const requestOf = (run: Pick<StoredRun, "dueAt" | "askedAt">): string | null =>
  run.dueAt ?? run.askedAt;

export const runRow = (row: Row): StoredRun => ({
  id: String(row.id),
  approvalRequestId: row.approval_request_id ? String(row.approval_request_id) : null,
  ruleId: row.rule_id === null ? null : String(row.rule_id),
  ruleName: String(row.rule_name),
  module: String(row.module),
  recordId: String(row.record_id),
  recordLabel: String(row.record_label),
  trigger: row.trigger as RunTrigger,
  branch: Number(row.branch),
  status: row.status as RunStatus,
  reason: (row.reason as RunReason | null) ?? null,
  actions: row.actions as RunAction[],
  scheduled: row.scheduled_id !== null,
  scheduledId: row.scheduled_id === null ? null : String(row.scheduled_id),
  dueAt: isoOrNull(row.due_at),
  createdAt: iso(row.created_at),
  finishedAt: isoOrNull(row.finished_at),
  snapshot: (row.snapshot as Record<string, unknown> | null) ?? null,
  actorUserId: String(row.actor_user_id),
  rootId: String(row.root_id),
  path: row.path as string[],
  askedAt: exactOrNull(row.asked_at),
});
