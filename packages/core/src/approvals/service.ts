import { type SQL, sql } from "drizzle-orm";
import { currentChannels } from "../access/channel";
import { getAccessSnapshot, keptRecords } from "../access/context";
import { closedTeamModules } from "../access/evaluate";
import { mayHearOf } from "../access/team-people";
import { zoneOf } from "../automation/database";
import { outgoingFields } from "../compliance/limits";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  RecordLockedForApprovalError,
  ValidationError,
} from "../errors";
import {
  getNotificationService,
  type NotificationKind,
  type NotificationService,
} from "../notifications";
import { decodeCursor, encodeCursor } from "../notifications/service";
import { createRecordAccessChecker, moduleViewAllowed } from "../records/access-policy";
import type {
  ModuleMetadataReader,
  ModuleReadProjection,
  RecordService,
} from "../records/contract";
import { derivedId } from "../records/derived-id";
import { concealed } from "../records/fixture/unseen-errors";
import {
  type RecordMoves,
  type RecordSet,
  type RecordWriteEvent,
  type RecordWriteObserver,
  WriteObserverFailure,
} from "../records/write-observer";
import { withOrg, withReservedOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { matchesCondition } from "./criteria";
import { type ApproverDirectory, accessApproverDirectory } from "./directory";
import { type FieldUpdateValidator, mapProcess, ProcessService } from "./process-service";

export type { ApproverDirectory } from "./directory";

import type { NamedReason } from "./reasons";
import { chosenReasons, loadRejectReasons } from "./reject-reasons";
import { isAdmin, iso, isoOrNull, isUuid, pgCode, type Row, rowsOf } from "./shared";
import {
  type ActionKind,
  APPROVAL_OPEN_STATUSES,
  type ApprovalDetail,
  type ApprovalHistoryItem,
  type ApprovalListItem,
  type ApprovalProcess,
  type ApproverState,
  type DecisionAction,
  type DecisionInput,
  decisionSchema,
  type Page,
  type ProcessKind,
  type ProcessStep,
  type RecordApprovalStatus,
  type RequestStatus,
  type UserRef,
} from "./types";

export const APPROVAL_PAGE_SIZE = 20;
const OPEN = APPROVAL_OPEN_STATUSES as readonly string[];
const OPEN_SQL = sql.raw(`('${APPROVAL_OPEN_STATUSES.join("','")}')`);

const EXACT_STATUSES: Record<ProcessKind, readonly string[]> = {
  approval: ["approved", "rejected", "recalled"],
  review: ["waiting_review", "in_review", "waiting_rereview", "approved", "rejected", "recalled"],
};

export type SystemRecords = Pick<RecordService, "get" | "update"> &
  Partial<ModuleMetadataReader> &
  Partial<FieldUpdateValidator>;

/** The decision whose field updates a system write belongs to. */
export interface ApprovalDecision {
  processId: string;
  /** Collects work that must wait until the decision is stored and the record unlocked. */
  defer(work: () => Promise<void>): void;
}

export type ApprovalServiceDeps = {
  /** Record access for system-actor field updates; never wired to the write observer. */
  systemRecords?: (ctx: OrgContext, decision?: ApprovalDecision) => SystemRecords;
  notifications?: NotificationService;
  directory?: ApproverDirectory;
};

type RequestRow = {
  id: string;
  processId: string;
  kind: ProcessKind;
  module: string;
  recordId: string;
  label: string;
  submitter: string;
  submittedAt: string;
  step: number;
  status: RequestStatus;
  decidedAt: string | null;
};

function mapRequest(row: Row): RequestRow {
  return {
    id: String(row.id),
    processId: String(row.process_id),
    kind: row.kind as ProcessKind,
    module: String(row.record_module),
    recordId: String(row.record_id),
    label: String(row.record_label ?? ""),
    submitter: String(row.submitter_user_id),
    submittedAt: iso(row.submitted_at),
    step: Number(row.current_step),
    status: row.status as RequestStatus,
    decidedAt: isoOrNull(row.decided_at),
  };
}

function ownerOf(fields: Readonly<Record<string, unknown>>): string | null {
  const owner = fields.Owner;
  if (typeof owner === "string") return owner;
  if (owner && typeof owner === "object" && "id" in owner)
    return String((owner as { id: unknown }).id);
  return null;
}

function listItem(row: Row): ApprovalListItem {
  const steps = (row.steps ?? []) as ProcessStep[];
  const step = Number(row.current_step);
  return {
    id: String(row.id),
    kind: row.kind as ProcessKind,
    processId: String(row.process_id),
    processName: String(row.process_name ?? ""),
    module: String(row.record_module),
    recordId: String(row.record_id),
    recordLabel: String(row.record_label ?? ""),
    step,
    stepName: steps[step - 1]?.name ?? "",
    status: row.status as RequestStatus,
    submitter: { id: String(row.submitter_user_id), name: String(row.submitter_name ?? "") },
    submittedAt: iso(row.submitted_at),
    reviewFieldCount: Array.isArray(row.review_fields) ? row.review_fields.length : 0,
  };
}

export const QUEUE_SORTS = [
  "submitted_desc",
  "submitted_asc",
  "record_asc",
  "record_desc",
] as const;
type QueueSort = (typeof QUEUE_SORTS)[number];

function encodeNameCursor(label: string, id: string): string {
  return Buffer.from(JSON.stringify(["n", label, id])).toString("base64url");
}

function decodeNameCursor(cursor: string): [string, string] {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) &&
      parsed[0] === "n" &&
      typeof parsed[1] === "string" &&
      typeof parsed[2] === "string" &&
      isUuid(parsed[2])
    )
      return [parsed[1], parsed[2]];
  } catch {
    // Falls through to the validation error.
  }
  throw new ValidationError({ cursor: ["The page cursor is not valid."] });
}

/** Id of the action a record write leaves behind; the same for a repeated delivery. */
function submissionId(event: RecordWriteEvent): string | null {
  return event.eventId ? derivedId("approval", event.eventId) : null;
}

const LIST_COLUMNS = sql`r.id, r.kind, r.process_id, p.name AS process_name, p.steps, r.record_module,
  r.record_id, r.record_label, r.current_step, r.status, r.submitter_user_id, su.name AS submitter_name,
  r.submitted_at, p.review_fields`;
const LIST_JOINS = sql`FROM approval_requests r
  JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
  JOIN users su ON su.id = r.submitter_user_id`;

/** Requests of records that may leave the way this work goes; `r` is the request. */
async function withoutKept(ctx: OrgContext): Promise<SQL> {
  const kept = await keptRecords(ctx);
  return kept.length
    ? sql`AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${JSON.stringify(kept)}::jsonb) AS k
        WHERE (r.record_module, r.record_id) = (k->>'module', k->>'id'))`
    : sql``;
}

export class ApprovalService {
  readonly processes: ProcessService;
  private readonly notifications: NotificationService;
  private readonly directory: ApproverDirectory;

  constructor(private readonly deps: ApprovalServiceDeps = {}) {
    this.processes = new ProcessService(deps.systemRecords);
    this.notifications = deps.notifications ?? getNotificationService();
    this.directory = deps.directory ?? accessApproverDirectory;
  }

  // ---------------------------------------------------------------- record write path

  /**
   * The generic observer for every module (ADR 0018 §5), bound to the writing user. A write that
   * follows from the decision of one of the `decided` processes does not start it again.
   */
  writeObserver(ctx: OrgContext, decided: readonly string[] = []): RecordWriteObserver {
    return {
      assertEditable: (input) => this.assertEditable(ctx, input.module, input.ids, input.operation),
      submit: (events, moves) => this.submitWrites(ctx, events, moves, decided),
      afterWrite: async () => {},
    };
  }

  /** §4.5: an open approval locks edits except for administrators and current approvers. */
  async assertEditable(
    ctx: OrgContext,
    module: string,
    ids: readonly string[],
    operation: "update" | "delete",
  ): Promise<void> {
    if (ctx.role === "admin" || ids.length === 0) return;
    const locked = await withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT r.id, r.current_step,
                EXISTS (SELECT 1 FROM approval_request_approvers a
                  WHERE a.organization_id = r.organization_id AND a.request_id = r.id
                    AND a.step = r.current_step AND a.user_id = ${ctx.userId} AND a.state = 'pending') AS is_approver
              FROM approval_requests r
              WHERE r.organization_id = ${ctx.orgId} AND r.kind = 'approval' AND r.status = 'pending'
                AND r.record_module = ${module} AND r.record_id = ANY(${pgTextArray(ids)}::text[])`,
        ),
      );
      if (rows.length === 0) return false;
      if (operation === "delete") return true;
      return rows.some((row) => !row.is_approver);
    });
    if (locked) throw new RecordLockedForApprovalError();
  }

  /**
   * The open approval of a record, or null. The caller has already checked that the viewer may
   * read the record; the rights follow the same rule as {@link assertEditable}.
   */
  async recordStatus(
    ctx: OrgContext,
    module: string,
    recordId: string,
  ): Promise<RecordApprovalStatus | null> {
    return withOrg(ctx, async (tx) => {
      const request = rowsOf(
        await tx.execute(
          sql`SELECT r.id, r.current_step, r.submitted_at, p.name AS process_name
              FROM approval_requests r
              JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
              WHERE r.organization_id = ${ctx.orgId} AND r.kind = 'approval' AND r.status = 'pending'
                AND r.record_module = ${module} AND r.record_id = ${recordId}
              LIMIT 1`,
        ),
      )[0];
      if (!request) return null;
      const approvers = rowsOf(
        await tx.execute(
          sql`SELECT a.user_id, u.name FROM approval_request_approvers a
              JOIN users u ON u.id = a.user_id
              WHERE a.organization_id = ${ctx.orgId} AND a.request_id = ${String(request.id)}
                AND a.step = ${Number(request.current_step)} AND a.state = 'pending'
              ORDER BY u.name, a.user_id`,
        ),
      ).map((row) => ({ id: String(row.user_id), name: String(row.name ?? "") }));
      const admin = ctx.role === "admin";
      return {
        requestId: String(request.id),
        processName: String(request.process_name ?? ""),
        submittedAt: iso(request.submitted_at),
        approvers,
        canEdit: admin || approvers.some((approver) => approver.id === ctx.userId),
        canDelete: admin,
      };
    });
  }

  async afterWrite(ctx: OrgContext, event: RecordWriteEvent): Promise<void> {
    await this.submitWrites(ctx, [event]);
  }

  /**
   * Stores the requests of all `events` or none, closes those of deleted records and reopens
   * those of restored ones. It runs in the order of the commits, so a late delete cannot close
   * a request that a restore has reopened. An event that arrives again after a crash is
   * recognised by its first action and changes nothing. Record writes wait for this work, so it
   * reads the events instead of the record service.
   */
  async submitWrites(
    ctx: OrgContext,
    events: readonly RecordWriteEvent[],
    moves: RecordMoves = { deleted: [], restored: [] },
    decided: readonly string[] = [],
  ): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await withReservedOrg(ctx, async (tx) => {
          for (const { module, ids } of moves.deleted)
            await this.closeRequests(tx, ctx, module, ids, "record_deleted");
          for (const set of moves.restored) await this.reopenRequests(tx, ctx, set);
          if (events.length) await this.submitAll(tx, ctx, events, decided);
        });
        return;
      } catch (error) {
        // A concurrent writer opened a request for a record first; the next attempt sees it.
        if (pgCode(error) === "23505" && attempt < 3) continue;
        // Fail closed (MEP-1518): the record service undoes a write whose request was not stored.
        throw new WriteObserverFailure("The approval request could not be submitted.", error);
      }
    }
  }

  private async submitAll(
    tx: Transaction,
    ctx: OrgContext,
    events: readonly RecordWriteEvent[],
    decided: readonly string[],
  ): Promise<void> {
    const processes = await this.processes.activeProcesses(tx, ctx.orgId);
    const actionIds = events.flatMap((event) => submissionId(event) ?? []);
    // What a process holds for is the same whoever saves, so its days are the organization's.
    const timeZone =
      ctx.orgTimeZone ?? (processes.length ? await zoneOf(tx, ctx.orgId) : undefined);
    const handled = new Set(
      rowsOf(
        await tx.execute(
          sql`SELECT id FROM approval_actions
              WHERE organization_id = ${ctx.orgId} AND id = ANY(${pgTextArray(actionIds)}::uuid[])`,
        ),
      ).map((row) => String(row.id)),
    );
    const recordIds = [...new Set(events.map((event) => event.record.id))];
    const open = new Map(
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM approval_requests
              WHERE organization_id = ${ctx.orgId} AND record_id = ANY(${pgTextArray(recordIds)}::text[])
                AND status IN ${OPEN_SQL} ORDER BY id FOR UPDATE`,
        ),
      )
        .map(mapRequest)
        .map((request) => [`${request.module}:${request.recordId}`, request]),
    );
    for (const event of events) {
      if (handled.has(submissionId(event) ?? "")) continue;
      const key = `${event.module}:${event.record.id}`;
      // Conversion ends the lead: nothing is left to approve on it.
      if (event.module === "Leads" && event.record.fields.Converted__s === true) {
        await this.closeRequests(tx, ctx, "Leads", [event.record.id], "record_converted");
        open.delete(key);
        continue;
      }
      const existing = open.get(key);
      if (existing) {
        if (await this.rearm(tx, ctx, existing, event))
          open.set(key, { ...existing, status: "waiting_review" });
        continue;
      }
      const process = processes.find(
        (candidate) =>
          candidate.module === event.module &&
          !decided.includes(candidate.id) &&
          (candidate.trigger === "create_or_edit" ||
            (candidate.trigger === "create") === (event.kind === "create")) &&
          matchesCondition(event.record.fields, candidate.criteria, timeZone),
      );
      if (process) open.set(key, await this.submit(tx, ctx, process, event));
    }
  }

  /** A closed request leaves every queue; a delete keeps its state for a restore. */
  private async closeRequests(
    tx: Transaction,
    ctx: OrgContext,
    module: string,
    ids: readonly string[],
    action: "record_deleted" | "record_converted",
  ): Promise<void> {
    const closed = rowsOf(
      await tx.execute(
        sql`UPDATE approval_requests SET status = 'recalled', decided_at = now(),
              closed_from_status = ${action === "record_deleted" ? sql`status` : null}
            WHERE organization_id = ${ctx.orgId} AND record_module = ${module}
              AND record_id = ANY(${pgTextArray(ids)}::text[]) AND status IN ${OPEN_SQL}
            RETURNING id, current_step`,
      ),
    );
    for (const row of closed)
      await this.logAction(
        tx,
        ctx.orgId,
        String(row.id),
        Number(row.current_step),
        ctx.userId,
        action,
        null,
        null,
      );
  }

  /**
   * Restoring a record puts back the request its deletion closed, at the same step. Without
   * this, deleting and restoring a record would be a way around its approval.
   */
  private async reopenRequests(
    tx: Transaction,
    ctx: OrgContext,
    { module, ids }: RecordSet,
  ): Promise<void> {
    const reopened = rowsOf(
      await tx.execute(
        sql`UPDATE approval_requests r SET status = r.closed_from_status, decided_at = NULL,
              closed_from_status = NULL
            WHERE r.organization_id = ${ctx.orgId} AND r.record_module = ${module}
              AND r.record_id = ANY(${pgTextArray(ids)}::text[])
              AND r.closed_from_status IS NOT NULL
              AND r.id = (SELECT l.id FROM approval_requests l
                WHERE l.organization_id = r.organization_id AND l.record_module = r.record_module
                  AND l.record_id = r.record_id ORDER BY l.submitted_at DESC, l.id DESC LIMIT 1)
            RETURNING r.id, r.current_step`,
      ),
    );
    for (const row of reopened)
      await this.logAction(
        tx,
        ctx.orgId,
        String(row.id),
        Number(row.current_step),
        ctx.userId,
        "record_restored",
        null,
        null,
      );
  }

  /** Review cycle: an edit by the owner (or submitter) after a rejection asks for a new review. */
  private async rearm(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    event: RecordWriteEvent,
  ): Promise<boolean> {
    if (request.kind !== "review" || request.status !== "waiting_rereview" || event.kind !== "edit")
      return false;
    const owner = ownerOf(event.record.fields);
    if (ctx.userId !== owner && ctx.userId !== request.submitter) return false;
    await tx.execute(
      sql`UPDATE approval_requests SET status = 'waiting_review', decided_at = NULL
          WHERE organization_id = ${ctx.orgId} AND id = ${request.id}`,
    );
    await tx.execute(
      sql`UPDATE approval_request_approvers SET state = 'pending'
          WHERE organization_id = ${ctx.orgId} AND request_id = ${request.id} AND step = ${request.step}
            AND state IN ('approved', 'rejected', 'skipped')`,
    );
    await this.logAction(
      tx,
      ctx.orgId,
      request.id,
      request.step,
      ctx.userId,
      "submitted",
      null,
      null,
      submissionId(event),
    );
    const reviewers = rowsOf(
      await tx.execute(
        sql`SELECT user_id FROM approval_request_approvers
            WHERE organization_id = ${ctx.orgId} AND request_id = ${request.id}
              AND step = ${request.step} AND state = 'pending'`,
      ),
    ).map((row) => String(row.user_id));
    await this.notifications.notify(tx, ctx.orgId, {
      recipients: reviewers,
      kind: "review_assigned",
      subject: subjectOf(request),
      actorUserId: ctx.userId,
    });
    return true;
  }

  private async submit(
    tx: Transaction,
    ctx: OrgContext,
    process: ApprovalProcess,
    event: RecordWriteEvent,
  ): Promise<RequestRow> {
    const status = process.kind === "review" ? "waiting_review" : "pending";
    const created = rowsOf(
      await tx.execute(
        sql`INSERT INTO approval_requests (organization_id, process_id, kind, record_module, record_id,
              record_label, submitter_user_id, current_step, status)
            VALUES (${ctx.orgId}, ${process.id}, ${process.kind}, ${event.module}, ${event.record.id},
              ${event.label.slice(0, 500)}, ${ctx.userId}, 1, ${status})
            RETURNING *`,
      ),
    )[0];
    if (!created) throw new Error("Request insert returned no row");
    const request = mapRequest(created);
    let resolutionError: string | null = null;
    let approvers: string[] = [];
    try {
      approvers = await this.resolveApprovers(tx, ctx.orgId, process.steps[0], event);
    } catch (error) {
      resolutionError = error instanceof Error ? error.message : "Approver resolution failed";
      console.error("Approval approver resolution failed", error);
    }
    // A step nobody can decide never approves itself (MEP-1518): it stays pending.
    if (!resolutionError && approvers.length === 0) resolutionError = noApprovers(1);
    await this.logAction(
      tx,
      ctx.orgId,
      request.id,
      1,
      ctx.userId,
      "submitted",
      resolutionError ? `resolution_error: ${resolutionError}`.slice(0, 500) : null,
      null,
      submissionId(event),
    );
    // The request stays open with no approvers; administrators see it in the "All" scope.
    if (!resolutionError) await this.openStep(tx, ctx, request, process, 1, approvers, ctx.userId);
    return request;
  }

  private async resolveApprovers(
    tx: Transaction,
    orgId: string,
    step: ProcessStep | undefined,
    event: Pick<RecordWriteEvent, "record" | "module">,
  ): Promise<string[]> {
    if (!step) return [];
    const { kind, refs } = step.approvers;
    let ids: string[] = [];
    if (kind === "users") {
      const valid = refs.filter(isUuid);
      if (valid.length)
        ids = rowsOf(
          await tx.execute(
            sql`SELECT user_id FROM memberships WHERE organization_id = ${orgId}
                AND user_id = ANY(${pgTextArray(valid)}::uuid[])`,
          ),
        ).map((row) => String(row.user_id));
    } else if (kind === "roles") {
      const roles = refs.filter((ref) => ref === "admin" || ref === "member");
      if (roles.length)
        ids = rowsOf(
          await tx.execute(
            sql`SELECT user_id FROM memberships WHERE organization_id = ${orgId}
                AND role = ANY(${pgTextArray(roles)}::text[])`,
          ),
        ).map((row) => String(row.user_id));
      ids = [...ids, ...(await this.directory.roleMembers(tx, orgId, refs))];
    } else if (kind === "groups") {
      ids = await this.directory.groupMembers(tx, orgId, refs);
    } else {
      ids = await this.directory.ownerManagers(tx, orgId, ownerOf(event.record.fields));
    }
    // Nobody outside a team module decides about its records (ADR 0046).
    return mayHearOf(tx, orgId, event.module, [...new Set(ids)]);
  }

  /**
   * Moves the request to `step` and assigns its approvers. A step without approvers stays
   * pending with a resolution error for an administrator to recall; it never auto-approves.
   */
  private async openStep(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    process: ApprovalProcess,
    step: number,
    approvers: readonly string[],
    actorId: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE approval_requests SET current_step = ${step}
          WHERE organization_id = ${ctx.orgId} AND id = ${request.id}`,
    );
    const next = { ...request, step };
    if (approvers.length === 0) {
      await this.logAction(
        tx,
        ctx.orgId,
        request.id,
        step,
        null,
        "submitted",
        `resolution_error: ${noApprovers(step)}`,
        null,
      );
      return;
    }
    for (const userId of approvers) {
      await tx.execute(
        sql`INSERT INTO approval_request_approvers (organization_id, request_id, step, user_id)
            VALUES (${ctx.orgId}, ${request.id}, ${step}, ${userId})
            ON CONFLICT (organization_id, request_id, step, user_id) DO UPDATE SET state = 'pending'`,
      );
    }
    await this.notifications.notify(tx, ctx.orgId, {
      recipients: approvers,
      kind: process.kind === "review" ? "review_assigned" : "approval_assigned",
      subject: subjectOf(next),
      actorUserId: actorId,
    });
  }

  private async finalize(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    process: ApprovalProcess,
    outcome: "approved" | "rejected",
    actorId: string | null,
    later: (() => Promise<void>)[],
  ): Promise<void> {
    const status =
      outcome === "approved"
        ? "approved"
        : process.kind === "review"
          ? "waiting_rereview"
          : "rejected";
    await tx.execute(
      sql`UPDATE approval_requests SET status = ${status},
            decided_at = ${status === "waiting_rereview" ? null : sql`now()`}
          WHERE organization_id = ${ctx.orgId} AND id = ${request.id}`,
    );
    await this.notifications.notify(tx, ctx.orgId, {
      recipients: [request.submitter],
      kind: process.kind === "review" ? "review_decided" : "approval_decided",
      subject: { ...subjectOf(request), outcome },
      actorUserId: actorId,
    });
    // Last: the record store is outside this transaction, so nothing may fail after it.
    const updates = outcome === "approved" ? process.onApprove : process.onReject;
    if (updates.length > 0) await this.applyFieldUpdates(ctx, request, updates, later);
  }

  /**
   * On-approve and on-reject updates run as the system actor, past the lock and without a new
   * request. The rules they start (ADR 0013) wait in `later` for the end of this transaction.
   */
  private async applyFieldUpdates(
    ctx: OrgContext,
    request: RequestRow,
    updates: ApprovalProcess["onApprove"],
    later: (() => Promise<void>)[],
  ): Promise<void> {
    const records = this.deps.systemRecords?.(ctx, {
      processId: request.processId,
      defer: (work) => later.push(work),
    });
    if (!records) return;
    const input = Object.fromEntries(updates.map((update) => [update.field, update.value]));
    try {
      await records.update(request.module, request.recordId, input);
    } catch (error) {
      // A record deleted while its request was open leaves nothing to update.
      if (error instanceof NotFoundError) return;
      // The system wrote, but a person reads the refusal: it names no field hidden from them.
      const snapshot = await getAccessSnapshot(ctx);
      const hidden = createRecordAccessChecker(snapshot).absentFields(request.module);
      // An approver may be asked about a record of a module their profile does not open.
      const opens = moduleViewAllowed(snapshot, request.module);
      const shown = concealed(error, (name) => opens && !hidden.has(name));
      if (!isAppError(shown) || shown.code !== "validation") throw shown;
      // Say what is wrong instead of blaming the decision: only the process can be corrected.
      const fields = Object.keys((shown as ValidationError).fieldErrors).join(", ");
      throw new ConflictError(
        fields
          ? errorText(
              "approvalUpdateRefused",
              `The field update of this process no longer fits the record (${fields}). Ask an administrator to correct the process.`,
              { fields },
            )
          : errorText(
              "approvalUpdateUnseen",
              "The field update of this process no longer fits the record. Ask an administrator to correct the process.",
            ),
      );
    }
  }

  private async logAction(
    tx: Transaction,
    orgId: string,
    requestId: string,
    step: number,
    actor: string | null,
    action: ActionKind,
    comment: string | null,
    target: string | null,
    id: string | null = null,
    review: ReviewOutcome | null = null,
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO approval_actions (organization_id, id, request_id, step, actor_user_id, action, comment,
            target_user_id, review_fields, reject_reasons, reject_reason_names)
          VALUES (${orgId}, coalesce(${id}::uuid, uuidv7()), ${requestId}, ${step}, ${actor}, ${action}, ${comment},
            ${target}, ${review && JSON.stringify(review.fields)}::jsonb, ${review && pgTextArray(review.reasons.map(({ id: reason }) => reason))}::text[],
            ${review && namesOf(review.reasons)}::jsonb)`,
    );
  }

  // ---------------------------------------------------------------- queue

  async counts(
    ctx: OrgContext,
  ): Promise<Record<"blueprint" | "approval" | "review" | "image_validation", number>> {
    return withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT r.kind, count(*)::int AS n
              FROM approval_request_approvers a
              JOIN approval_requests r ON r.organization_id = a.organization_id AND r.id = a.request_id
              WHERE a.organization_id = ${ctx.orgId} AND a.user_id = ${ctx.userId}
                AND a.state = 'pending' AND a.step = r.current_step AND r.status IN ${OPEN_SQL}
                AND r.status <> 'waiting_rereview' AND ${openModule(await this.closedFor(ctx))}
              GROUP BY r.kind`,
        ),
      );
      const count = (kind: string) => Number(rows.find((row) => row.kind === kind)?.n ?? 0);
      return {
        blueprint: 0,
        approval: count("approval"),
        review: count("review"),
        image_validation: 0,
      };
    });
  }

  async listQueue(
    ctx: OrgContext,
    params: {
      type: string;
      status?: string | undefined;
      module?: string | undefined;
      scope?: string | undefined;
      cursor?: string | undefined;
      limit?: number | undefined;
      /** Queue filters of the approvals tab: name parts, the requester and a submit window. */
      record?: string | undefined;
      process?: string | undefined;
      submitter?: string | undefined;
      /** Present owner of the record; a request keeps no copy, so it is read from the record. */
      owner?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      sort?: string | undefined;
    },
  ): Promise<Page<ApprovalListItem>> {
    if (params.type === "blueprint" || params.type === "image_validation")
      return { items: [], nextCursor: null };
    if (params.type !== "approval" && params.type !== "review")
      throw new ValidationError({
        type: ["Choose approval, review, blueprint or image_validation."],
      });
    const status = params.status ?? "pending";
    // Besides the two queues a caller may ask for one exact state, such as "waiting_rereview".
    const exact = EXACT_STATUSES[params.type].includes(status);
    if (status !== "pending" && status !== "decided" && !exact)
      throw new ValidationError({ status: ["Choose a status of this request type."] });
    const scope = params.scope ?? "mine";
    if (scope !== "mine" && scope !== "all")
      throw new ValidationError({ scope: ["Choose mine or all."] });
    const limit = Math.min(Math.max(params.limit ?? APPROVAL_PAGE_SIZE, 1), 50);
    const sort = (params.sort ?? "submitted_desc") as QueueSort;
    if (!QUEUE_SORTS.includes(sort))
      throw new ValidationError({ sort: [`Choose one of ${QUEUE_SORTS.join(", ")}.`] });
    const byName = sort === "record_asc" || sort === "record_desc";
    const descending = sort === "submitted_desc" || sort === "record_desc";
    const after = params.cursor
      ? byName
        ? decodeNameCursor(params.cursor)
        : decodeCursor(params.cursor)
      : null;
    const when = (value: string | undefined, name: string) => {
      if (!value) return null;
      if (Number.isNaN(Date.parse(value)))
        throw new ValidationError({ [name]: ["Enter a valid date and time."] });
      return new Date(value).toISOString();
    };
    const from = when(params.from, "from");
    const to = when(params.to, "to");
    if (params.submitter && !isUuid(params.submitter))
      throw new ValidationError({ submitter: ["Choose a user of this organization."] });
    if (params.owner && !isUuid(params.owner))
      throw new ValidationError({ owner: ["Choose a user of this organization."] });
    const contains = (value: string | undefined) =>
      value?.trim() ? `%${value.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const recordLike = contains(params.record);
    const processLike = contains(params.process);
    const key = byName ? sql`lower(r.record_label)` : sql`r.submitted_at`;
    const direction = descending ? sql`DESC` : sql`ASC`;
    const mayLeave = await withoutKept(ctx);
    return withOrg(ctx, async (tx) => {
      if (scope === "all" && !(await isAdmin(tx, ctx))) throw new ForbiddenError();
      const mine = sql`EXISTS (SELECT 1 FROM approval_request_approvers a
          WHERE a.organization_id = r.organization_id AND a.request_id = r.id AND a.user_id = ${ctx.userId}
            AND ${exact ? sql`true` : status === "pending" ? sql`a.state = 'pending' AND a.step = r.current_step AND r.status <> 'waiting_rereview'` : sql`a.state IN ('approved', 'rejected', 'delegated')`})`;
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT ${LIST_COLUMNS} ${LIST_JOINS}
              WHERE r.organization_id = ${ctx.orgId} AND r.kind = ${params.type} ${mayLeave}
                AND ${exact ? sql`r.status = ${status}` : status === "pending" ? sql`r.status IN ${OPEN_SQL}` : sql`(r.status NOT IN ${OPEN_SQL} OR ${scope === "mine" ? sql`true` : sql`false`})`}
                AND ${scope === "mine" ? mine : sql`true`}
                AND ${openModule(await this.closedFor(ctx))}
                ${params.module ? sql`AND r.record_module = ${params.module}` : sql``}
                ${recordLike ? sql`AND r.record_label ILIKE ${recordLike}` : sql``}
                ${processLike ? sql`AND p.name ILIKE ${processLike}` : sql``}
                ${params.submitter ? sql`AND r.submitter_user_id = ${params.submitter}::uuid` : sql``}
                ${
                  params.owner
                    ? sql`AND EXISTS (SELECT 1 FROM record_store_entries e
                        WHERE e.organization_id = r.organization_id AND e.kind = 'record'
                          AND e.module = r.record_module AND e.entry_key = r.record_id
                          AND coalesce(e.data #>> '{fields,Owner,id}', e.data #>> '{fields,Owner}') = ${params.owner})`
                    : sql``
                }
                ${from ? sql`AND r.submitted_at >= ${from}::timestamptz` : sql``}
                ${to ? sql`AND r.submitted_at < ${to}::timestamptz` : sql``}
                ${
                  after
                    ? descending
                      ? sql`AND (${key}, r.id) < (${byName ? sql`${after[0]}` : sql`${after[0]}::timestamptz`}, ${after[1]}::uuid)`
                      : sql`AND (${key}, r.id) > (${byName ? sql`${after[0]}` : sql`${after[0]}::timestamptz`}, ${after[1]}::uuid)`
                    : sql``
                }
              ORDER BY ${key} ${direction}, r.id ${direction} LIMIT ${limit + 1}`,
        ),
      );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(listItem),
        nextCursor:
          rows.length > limit && last
            ? byName
              ? encodeNameCursor(String(last.record_label ?? "").toLowerCase(), String(last.id))
              : encodeCursor(iso(last.submitted_at), String(last.id))
            : null,
      };
    });
  }

  /** Team modules the person does not open: what was asked about their records is gone, too. */
  private async closedFor(ctx: OrgContext): Promise<string[]> {
    return closedTeamModules(await getAccessSnapshot(ctx));
  }

  /** The viewer's relation to a request, or null when they must not know it exists. */
  private async relation(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
  ): Promise<{ pending: boolean; involved: boolean; admin: boolean } | null> {
    if ((await this.closedFor(ctx)).includes(request.module)) return null;
    const admin = await isAdmin(tx, ctx);
    const rows = rowsOf(
      await tx.execute(
        sql`SELECT step, state FROM approval_request_approvers
            WHERE organization_id = ${ctx.orgId} AND request_id = ${request.id} AND user_id = ${ctx.userId}`,
      ),
    );
    const pending = rows.some(
      (row) => row.state === "pending" && Number(row.step) === request.step,
    );
    const involved = rows.length > 0 || request.submitter === ctx.userId;
    if (!admin && !involved) return null;
    return { pending, involved, admin };
  }

  private async loadRequest(
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    lock = false,
  ): Promise<RequestRow> {
    if (!isUuid(id)) throw new NotFoundError();
    const row = rowsOf(
      await tx.execute(
        sql`SELECT * FROM approval_requests WHERE organization_id = ${ctx.orgId} AND id = ${id} ${lock ? sql`FOR UPDATE` : sql``}`,
      ),
    )[0];
    if (!row) throw new NotFoundError();
    return mapRequest(row);
  }

  /** Being a current approver grants read of the record for the life of the request (§4.3). */
  async hasApproverGrant(ctx: OrgContext, module: string, recordId: string): Promise<boolean> {
    if ((await this.closedFor(ctx)).includes(module)) return false;
    return withOrg(ctx, async (tx) => {
      const rows = await tx.execute(
        sql`SELECT 1 FROM approval_requests r
            JOIN approval_request_approvers a ON a.organization_id = r.organization_id
              AND a.request_id = r.id AND a.step = r.current_step
            WHERE r.organization_id = ${ctx.orgId} AND r.record_module = ${module}
              AND r.record_id = ${recordId} AND r.status IN ${OPEN_SQL}
              AND a.user_id = ${ctx.userId} AND a.state = 'pending' LIMIT 1`,
      );
      return rows.rows.length > 0;
    });
  }

  async detail(ctx: OrgContext, id: string): Promise<ApprovalDetail> {
    const kept = await keptRecords(ctx);
    const loaded = await withOrg(ctx, async (tx) => {
      const request = await this.loadRequest(tx, ctx, id);
      const relation = await this.relation(tx, ctx, request);
      if (!relation) throw new NotFoundError();
      if (kept.some((ref) => ref.module === request.module && ref.id === request.recordId))
        throw new NotFoundError();
      const header = rowsOf(
        await tx.execute(
          sql`SELECT ${LIST_COLUMNS}, p.steps AS process_steps ${LIST_JOINS}
              WHERE r.organization_id = ${ctx.orgId} AND r.id = ${id}`,
        ),
      )[0];
      if (!header) throw new NotFoundError();
      const approvers = rowsOf(
        await tx.execute(
          sql`SELECT a.step, a.user_id, u.name, a.state, a.delegated_from_user_id, d.name AS delegated_name
              FROM approval_request_approvers a JOIN users u ON u.id = a.user_id
              LEFT JOIN users d ON d.id = a.delegated_from_user_id
              WHERE a.organization_id = ${ctx.orgId} AND a.request_id = ${id}
              ORDER BY a.step, u.name, a.user_id`,
        ),
      );
      const actions = rowsOf(
        await tx.execute(
          sql`SELECT x.id, x.step, x.action, x.comment, x.acted_at, x.actor_user_id, au.name AS actor_name,
                x.target_user_id, tu.name AS target_name, x.review_fields, x.reject_reasons, x.reject_reason_names
              FROM approval_actions x LEFT JOIN users au ON au.id = x.actor_user_id
              LEFT JOIN users tu ON tu.id = x.target_user_id
              WHERE x.organization_id = ${ctx.orgId} AND x.request_id = ${id}
              ORDER BY x.acted_at, x.id`,
        ),
      );
      const mayReject =
        request.kind === "review" && relation.pending && request.status !== "waiting_rereview";
      const reasons = mayReject ? (await loadRejectReasons(tx, ctx.orgId)).reasons : [];
      return { request, relation, header, approvers, actions, reasons };
    });
    const { request, relation, header, approvers, actions, reasons } = loaded;
    const steps = (header.process_steps ?? []) as ProcessStep[];
    const open = OPEN.includes(request.status);
    return {
      request: {
        ...listItem(header),
        decidedAt: request.decidedAt,
        stepCount: steps.length,
      },
      record: await this.recordSummary(ctx, request, (header.review_fields ?? []) as string[]),
      steps: steps.map((step, index) => ({
        step: index + 1,
        name: step.name,
        rule: step.rule,
        approvers: approvers
          .filter((row) => Number(row.step) === index + 1)
          .map((row) => ({
            id: String(row.user_id),
            name: String(row.name ?? ""),
            state: row.state as ApproverState,
            delegatedFrom: row.delegated_from_user_id
              ? { id: String(row.delegated_from_user_id), name: String(row.delegated_name ?? "") }
              : null,
          })),
      })),
      actions: actions.map((row) => ({
        id: String(row.id),
        step: Number(row.step),
        action: row.action as ActionKind,
        actor: userRef(row.actor_user_id, row.actor_name),
        target: userRef(row.target_user_id, row.target_name),
        comment: row.comment ? String(row.comment) : null,
        rejectedFields: ((row.review_fields ?? []) as ReviewOutcome["fields"]).flatMap(
          ({ field, approved }) => (approved ? [] : [field]),
        ),
        reasons: ((row.reject_reasons ?? []) as string[]).map((reason) => ({
          id: reason,
          name: ((row.reject_reason_names ?? {}) as Record<string, string>)[reason] ?? null,
        })),
        actedAt: iso(row.acted_at),
      })),
      rejectReasons: open
        ? reasons.flatMap(({ id: reason, name, active }) => (active ? [{ id: reason, name }] : []))
        : [],
      permissions: {
        canDecide: open && relation.pending && request.status !== "waiting_rereview",
        canRecall: open && (relation.admin || request.submitter === ctx.userId),
      },
    };
  }

  /** The approver's scoped read: only the business card fields (approval) or the review fields. */
  private async recordSummary(
    ctx: OrgContext,
    request: RequestRow,
    reviewFields: readonly string[],
  ): Promise<ApprovalDetail["record"]> {
    const records = this.deps.systemRecords?.(ctx);
    if (!records) return null;
    try {
      const record = await records.get(request.module, request.recordId);
      let names: readonly string[] = reviewFields;
      if (request.kind === "approval") {
        const projection = await records.getModuleProjection?.(request.module);
        names = projection ? cardFields(projection) : Object.keys(record.fields).slice(0, 8);
      }
      // The read is the system's, and an approver may have no right to the record itself: what may
      // not leave this way is taken out here (ADR 0042) and a masked value stays masked (ADR 0053).
      const shown = await outgoingFields(ctx, request.module, record, ...currentChannels());
      if (!shown) return null;
      const fields: Record<string, unknown> = {};
      for (const name of names) if (name in shown) fields[name] = shown[name];
      return { module: request.module, id: request.recordId, label: request.label, fields };
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }

  // ---------------------------------------------------------------- decisions

  async decide(
    ctx: OrgContext,
    id: string,
    action: DecisionAction,
    rawInput: DecisionInput = {},
  ): Promise<ApprovalDetail> {
    const parsed = decisionSchema.safeParse(rawInput);
    if (!parsed.success) throw new ValidationError({ body: ["Send a valid decision."] });
    const input = parsed.data;
    const later: (() => Promise<void>)[] = [];
    await withOrg(ctx, async (tx) => {
      const request = await this.loadRequest(tx, ctx, id, true);
      const relation = await this.relation(tx, ctx, request);
      if (!relation) throw new NotFoundError();
      if (!OPEN.includes(request.status))
        throw new ConflictError("This request is already closed.");
      const process = await this.loadProcess(tx, ctx, request.processId);
      const comment = input.comment ? input.comment : null;
      if (action === "recall") {
        if (!relation.admin && request.submitter !== ctx.userId) throw new ForbiddenError();
        await tx.execute(
          sql`UPDATE approval_request_approvers SET state = 'skipped'
              WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND state = 'pending'`,
        );
        await tx.execute(
          sql`UPDATE approval_requests SET status = 'recalled', decided_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        );
        await this.logAction(
          tx,
          ctx.orgId,
          id,
          request.step,
          ctx.userId,
          "recalled",
          comment,
          null,
        );
        return;
      }
      if (request.status === "waiting_rereview")
        throw new ConflictError("This item waits for the record owner to edit it again.");
      if (!relation.pending) throw new ForbiddenError();
      const step = process.steps[request.step - 1];
      if (!step) throw new ConflictError("The process no longer has this step.");

      if (action === "delegate") {
        const target = input.targetUserId;
        if (!target) throw new ValidationError({ targetUserId: ["Choose a user to delegate to."] });
        if (target === ctx.userId)
          throw new ValidationError({ targetUserId: ["Choose another user."] });
        const member = await tx.execute(
          sql`SELECT 1 FROM memberships WHERE organization_id = ${ctx.orgId} AND user_id = ${target}`,
        );
        const hears = await mayHearOf(tx, ctx.orgId, request.module, [target]);
        if (member.rows.length === 0 || !hears.length)
          throw new ValidationError({
            targetUserId: [errorText("chooseMember", "Choose a member of this organization.")],
          });
        const already = await tx.execute(
          sql`SELECT 1 FROM approval_request_approvers
              WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
                AND user_id = ${target} AND state = 'pending'`,
        );
        if (already.rows.length > 0)
          throw new ValidationError({ targetUserId: ["This user is already an approver."] });
        await tx.execute(
          sql`UPDATE approval_request_approvers SET state = 'delegated'
              WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
                AND user_id = ${ctx.userId}`,
        );
        await tx.execute(
          sql`INSERT INTO approval_request_approvers
                (organization_id, request_id, step, user_id, state, delegated_from_user_id)
              VALUES (${ctx.orgId}, ${id}, ${request.step}, ${target}, 'pending', ${ctx.userId})
              ON CONFLICT (organization_id, request_id, step, user_id)
              DO UPDATE SET state = 'pending', delegated_from_user_id = ${ctx.userId}`,
        );
        await this.logAction(
          tx,
          ctx.orgId,
          id,
          request.step,
          ctx.userId,
          "delegated",
          comment,
          target,
        );
        await this.notifications.notify(tx, ctx.orgId, {
          recipients: [target],
          kind: assignedKind(request.kind),
          subject: subjectOf(request),
          actorUserId: ctx.userId,
        });
        return;
      }

      if (action === "reject" && !comment)
        throw new ValidationError({ comment: ["A comment is required to reject."] });
      const review = reviewOutcome(
        process,
        action === "approve",
        input,
        await chosenReasons(tx, ctx.orgId, input.reasons ?? []),
      );
      const decided: ApproverState = action === "approve" ? "approved" : "rejected";
      await tx.execute(
        sql`UPDATE approval_request_approvers SET state = ${decided}
            WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
              AND user_id = ${ctx.userId}`,
      );
      await this.logAction(
        tx,
        ctx.orgId,
        id,
        request.step,
        ctx.userId,
        action === "approve" ? "approved" : "rejected",
        comment,
        null,
        null,
        review,
      );
      const remaining = Number(
        rowsOf(
          await tx.execute(
            sql`SELECT count(*)::int AS n FROM approval_request_approvers
                WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
                  AND state = 'pending'`,
          ),
        )[0]?.n ?? 0,
      );
      const stepDone = action === "reject" || step.rule === "any" || remaining === 0;
      if (!stepDone) return;
      await tx.execute(
        sql`UPDATE approval_request_approvers SET state = 'skipped'
            WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
              AND state = 'pending'`,
      );
      if (action === "reject") {
        await this.finalize(tx, ctx, request, process, "rejected", ctx.userId, later);
      } else if (request.step >= process.steps.length) {
        await this.finalize(tx, ctx, request, process, "approved", ctx.userId, later);
      } else {
        const record = await this.currentRecord(ctx, request);
        const following = await this.resolveApprovers(tx, ctx.orgId, process.steps[request.step], {
          module: request.module,
          record,
        });
        await this.openStep(tx, ctx, request, process, request.step + 1, following, ctx.userId);
      }
    });
    for (const work of later)
      await work().catch((error) => console.error("Work after a decision failed", error));
    return this.detail(ctx, id);
  }

  private async currentRecord(
    ctx: OrgContext,
    request: RequestRow,
  ): Promise<RecordWriteEvent["record"]> {
    try {
      const record = await this.deps.systemRecords?.(ctx).get(request.module, request.recordId);
      if (record) return record;
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    return { id: request.recordId, fields: {} };
  }

  private async loadProcess(
    tx: Transaction,
    ctx: OrgContext,
    id: string,
  ): Promise<ApprovalProcess> {
    const row = rowsOf(
      await tx.execute(
        sql`SELECT * FROM approval_processes WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      ),
    )[0];
    if (!row) throw new NotFoundError();
    return mapProcess(row);
  }

  // ---------------------------------------------------------------- history

  private historyFilters(
    ctx: OrgContext,
    admin: boolean,
    params: {
      type?: string | undefined;
      module?: string | undefined;
      user?: string | undefined;
      action?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
    },
  ) {
    for (const [name, value] of [
      ["from", params.from],
      ["to", params.to],
    ] as const) {
      if (value !== undefined && Number.isNaN(Date.parse(value)))
        throw new ValidationError({ [name]: ["Send an ISO date."] });
    }
    if (params.user !== undefined && !isUuid(params.user))
      throw new ValidationError({ user: ["Send a user id."] });
    if (params.type !== undefined && params.type !== "approval" && params.type !== "review")
      throw new ValidationError({ type: ["Choose approval or review."] });
    return sql`${
      admin
        ? sql`true`
        : sql`(r.submitter_user_id = ${ctx.userId} OR EXISTS (
        SELECT 1 FROM approval_request_approvers v WHERE v.organization_id = r.organization_id
          AND v.request_id = r.id AND v.user_id = ${ctx.userId}))`
    }
      ${params.type ? sql`AND r.kind = ${params.type}` : sql``}
      ${params.module ? sql`AND r.record_module = ${params.module}` : sql``}
      ${params.user ? sql`AND x.actor_user_id = ${params.user}` : sql``}
      ${params.action ? sql`AND x.action = ${params.action}` : sql``}
      ${params.from ? sql`AND x.acted_at >= ${params.from}::timestamptz` : sql``}
      ${params.to ? sql`AND x.acted_at <= ${params.to}::timestamptz` : sql``}`;
  }

  async history(
    ctx: OrgContext,
    params: {
      type?: string | undefined;
      module?: string | undefined;
      user?: string | undefined;
      action?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      cursor?: string | undefined;
      limit?: number | undefined;
    },
  ): Promise<Page<ApprovalHistoryItem>> {
    const limit = Math.min(Math.max(params.limit ?? APPROVAL_PAGE_SIZE, 1), 50);
    const after = params.cursor ? decodeCursor(params.cursor) : null;
    const mayLeave = await withoutKept(ctx);
    return withOrg(ctx, async (tx) => {
      const where = sql`${this.historyFilters(ctx, await isAdmin(tx, ctx), params)}
        AND ${openModule(await this.closedFor(ctx))}`;
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT x.id, x.request_id, x.step, x.action, x.comment, x.acted_at, r.kind, r.record_module,
                r.record_id, r.record_label, p.name AS process_name,
                x.actor_user_id, au.name AS actor_name, x.target_user_id, tu.name AS target_name
              FROM approval_actions x
              JOIN approval_requests r ON r.organization_id = x.organization_id AND r.id = x.request_id
              JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
              LEFT JOIN users au ON au.id = x.actor_user_id
              LEFT JOIN users tu ON tu.id = x.target_user_id
              WHERE x.organization_id = ${ctx.orgId} AND ${where} ${mayLeave}
                ${after ? sql`AND (x.acted_at, x.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : sql``}
              ORDER BY x.acted_at DESC, x.id DESC LIMIT ${limit + 1}`,
        ),
      );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map((row) => ({
          id: String(row.id),
          requestId: String(row.request_id),
          kind: row.kind as ProcessKind,
          module: String(row.record_module),
          recordId: String(row.record_id),
          recordLabel: String(row.record_label ?? ""),
          processName: String(row.process_name),
          step: Number(row.step),
          action: row.action as ActionKind,
          actor: userRef(row.actor_user_id, row.actor_name),
          target: userRef(row.target_user_id, row.target_name),
          comment: row.comment ? String(row.comment) : null,
          actedAt: iso(row.acted_at),
        })),
        nextCursor:
          rows.length > limit && last ? encodeCursor(iso(last.acted_at), String(last.id)) : null,
      };
    });
  }

  async historyMeta(ctx: OrgContext): Promise<{
    types: string[];
    actions: ActionKind[];
    modules: string[];
    users: UserRef[];
  }> {
    return withOrg(ctx, async (tx) => {
      const where = sql`${this.historyFilters(ctx, await isAdmin(tx, ctx), {})}
        AND ${openModule(await this.closedFor(ctx))}`;
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT DISTINCT r.record_module, x.actor_user_id, au.name AS actor_name
              FROM approval_actions x
              JOIN approval_requests r ON r.organization_id = x.organization_id AND r.id = x.request_id
              LEFT JOIN users au ON au.id = x.actor_user_id
              WHERE x.organization_id = ${ctx.orgId} AND ${where}`,
        ),
      );
      const users = new Map<string, UserRef>();
      for (const row of rows) {
        const ref = userRef(row.actor_user_id, row.actor_name);
        if (ref) users.set(ref.id, ref);
      }
      return {
        types: ["approval", "review"],
        actions: [
          "submitted",
          "approved",
          "rejected",
          "delegated",
          "recalled",
          "record_deleted",
          "record_restored",
          "record_converted",
        ],
        modules: [...new Set(rows.map((row) => String(row.record_module)))].sort(),
        users: [...users.values()].sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
  }
}

/**
 * The fields an approver sees. Most modules configure no business card, and an approver who
 * sees an empty card cannot decide, so those show the first fields of the module's form.
 */
function cardFields(
  module: Pick<ModuleReadProjection, "businessCardFields" | "fields">,
): readonly string[] {
  if (module.businessCardFields.length > 0) return module.businessCardFields;
  return module.fields
    .filter((field) => field.views.view && field.views.edit && field.dataType !== "profileimage")
    .slice(0, 8)
    .map((field) => field.apiName);
}

/** What one decision of a review says about its fields; a field nobody spoke of is not listed. */
interface ReviewOutcome {
  fields: { field: string; approved: boolean }[];
  reasons: readonly NamedReason[];
}

/** The names that are not those of ready reasons, by the id of the reason. */
const namesOf = (reasons: readonly NamedReason[]) =>
  JSON.stringify(Object.fromEntries(reasons.flatMap(({ id, name }) => (name ? [[id, name]] : []))));

function reviewOutcome(
  { kind, reviewFields }: Pick<ApprovalProcess, "kind" | "reviewFields">,
  approved: boolean,
  { rejectedFields = [] }: DecisionInput,
  reasons: readonly NamedReason[],
): ReviewOutcome | null {
  if ((kind !== "review" || approved) && rejectedFields.length + reasons.length > 0)
    throw new ValidationError({ reasons: ["Only a rejected review names fields and reasons."] });
  if (kind !== "review") return null;
  if (rejectedFields.some((field) => !reviewFields.includes(field)))
    throw new ValidationError({ rejectedFields: ["Choose fields of this review."] });
  const fields = approved ? reviewFields : [...new Set(rejectedFields)];
  return { fields: fields.map((field) => ({ field, approved })), reasons };
}

function noApprovers(step: number): string {
  return `No approver could be resolved for step ${step}.`;
}

function userRef(id: unknown, name: unknown): UserRef | null {
  return id ? { id: String(id), name: String(name ?? "") } : null;
}

function assignedKind(kind: ProcessKind): NotificationKind {
  return kind === "review" ? "review_assigned" : "approval_assigned";
}

function subjectOf(request: Pick<RequestRow, "id" | "module" | "recordId">) {
  return { requestId: request.id, recordModule: request.module, recordId: request.recordId };
}

/** Leaves out the requests of these modules. */
const openModule = (closed: readonly string[]) =>
  closed.length ? sql`r.record_module <> ALL(${pgTextArray(closed)}::text[])` : sql`true`;

/** A Postgres array literal built from validated scalars, safe to cast with a type suffix. */
function pgTextArray(values: readonly string[]) {
  const literal = `{${values.map((value) => `"${value.replace(/[\\"]/g, "\\$&")}"`).join(",")}}`;
  return sql`${literal}`;
}

let shared: ApprovalService | undefined;
export function configureApprovalService(deps: ApprovalServiceDeps): ApprovalService {
  shared = new ApprovalService(deps);
  return shared;
}
export function getApprovalService(deps?: ApprovalServiceDeps): ApprovalService {
  shared ??= new ApprovalService(deps);
  return shared;
}
