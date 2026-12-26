import { type SQL, sql } from "drizzle-orm";
import { currentChannels } from "../access/channel";
import { getAccessSnapshot, keptRecords } from "../access/context";
import { closedTeamModules } from "../access/evaluate";
import { mayHearOf } from "../access/team-people";
import { zoneOf } from "../automation/database";
import type { AutomationEngine } from "../automation/engine";
import { resolveActions } from "../automation/library";
import type { ActionItem, RunAction } from "../automation/model";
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
import { recordLabel } from "../feeds/service";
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
import { afterOrgTransaction, outsideOrg, withOrg, withReservedOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type ApproverDirectory, accessApproverDirectory } from "./directory";
import { type FieldUpdateValidator, mapProcess, ProcessService } from "./process-service";

export type { ApproverDirectory } from "./directory";

import type { NamedReason } from "./reasons";
import { chosenReasons, loadRejectReasons } from "./reject-reasons";
import {
  advanceStages,
  initialStages,
  matchingProcess,
  mayEditApproval,
  rejectionTarget,
  stageOpeningOrder,
} from "./rules";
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
  FINAL_ACTION_KINDS,
  type Page,
  type ProcessKind,
  type ProcessStep,
  type RecordApprovalStatus,
  type RequestStatus,
  type RuleSnapshot,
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
  storeActions?: AutomationEngine["storeApprovalActions"];
  runActions?: AutomationEngine["runScheduled"];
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
  snapshot: RuleSnapshot | null;
  openSteps: number[] | null;
  approvedSteps: number[];
  reopenedAt: number;
  revision: number;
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
    snapshot: (row.rule_snapshot as RuleSnapshot | null) ?? null,
    openSteps: (row.open_steps as number[] | null) ?? null,
    approvedSteps: (row.approved_steps as number[] | null) ?? [],
    reopenedAt: Number(row.reopened_at_revision ?? 0),
    revision: Number(row.decision_revision ?? 0),
  };
}

function ownerOf(fields: Readonly<Record<string, unknown>>): string | null {
  return userIdOf(fields.Owner);
}

function userIdOf(owner: unknown): string | null {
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
    ...(row.rule_position ? { rulePosition: Number(row.rule_position) } : {}),
    ...(Array.isArray(row.open_steps)
      ? {
          openStages: (row.open_steps as number[]).map((step) => ({
            step,
            name: steps[step - 1]?.name ?? "",
          })),
        }
      : {}),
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

const PROCESS_NAME = sql`coalesce(r.rule_snapshot->>'processName', p.name)`;
const PENDING_STAGE = sql`a.step = ANY(coalesce(r.open_steps, ARRAY[r.current_step]))`;
const LIST_COLUMNS = sql`r.id, r.kind, r.process_id, ${PROCESS_NAME} AS process_name,
  coalesce(r.rule_snapshot->'steps', p.steps) AS steps, r.open_steps,
  r.rule_snapshot->>'position' AS rule_position, r.record_module,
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
      assertEditable: (input) =>
        this.assertEditable(ctx, input.module, input.ids, input.operation, input.fields),
      submit: (events, moves) => this.submitWrites(ctx, events, moves, decided),
      afterWrite: (event) => this.runSubmissionActions(ctx, event),
    };
  }

  /** The latest approval governs the lock, in addition to the normal record rights. */
  async assertEditable(
    ctx: OrgContext,
    module: string,
    ids: readonly string[],
    operation: "update" | "delete",
    fields?: readonly string[],
    decisionRequestId?: string,
  ): Promise<void> {
    if (ctx.role === "admin" || ids.length === 0) return;
    const locked = await withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`SELECT DISTINCT ON (r.record_id)
          r.id, r.status, r.rule_snapshot, p.deleted_at,
          EXISTS (SELECT 1 FROM approval_request_approvers a
            WHERE a.organization_id = r.organization_id AND a.request_id = r.id
              AND ${PENDING_STAGE} AND a.user_id = ${ctx.userId} AND a.state = 'pending') AS is_approver
        FROM approval_requests r
        JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
        WHERE r.organization_id = ${ctx.orgId} AND r.kind = 'approval'
          AND r.record_module = ${module} AND r.record_id = ANY(${pgTextArray(ids)}::text[])
        ORDER BY r.record_id, (r.status = 'pending') DESC, r.submitted_at DESC, r.id DESC`),
      );
      return rows.some((row) => {
        if (row.id === decisionRequestId || row.deleted_at) return false;
        const rule = (row.rule_snapshot as RuleSnapshot | null) ?? null;
        if (row.status === "pending")
          return (
            operation === "delete" ||
            !mayEditApproval(rule, "pending", false, Boolean(row.is_approver), fields)
          );
        return (
          operation === "update" &&
          row.status === "rejected" &&
          !mayEditApproval(rule, "rejected", false, false, fields)
        );
      });
    });
    if (locked) throw new RecordLockedForApprovalError();
  }

  async recordStatus(
    ctx: OrgContext,
    module: string,
    recordId: string,
    owner?: string | null,
  ): Promise<RecordApprovalStatus | null> {
    const checker = createRecordAccessChecker(await getAccessSnapshot(ctx));
    const hidden = checker.absentFields(module);
    return withOrg(ctx, async (tx) => {
      const row = rowsOf(
        await tx.execute(sql`SELECT r.*, ${PROCESS_NAME} AS process_name,
          p.deleted_at, p.active AS process_active, r.decided_at >= now() - interval '180 days' AS within_resubmit
        FROM approval_requests r
        JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
        WHERE r.organization_id = ${ctx.orgId} AND r.kind = 'approval'
          AND r.record_module = ${module} AND r.record_id = ${recordId}
        ORDER BY (r.status = 'pending') DESC, r.submitted_at DESC, r.id DESC LIMIT 1`),
      )[0];
      if (!row || row.deleted_at || (row.status !== "pending" && row.status !== "rejected"))
        return null;
      const request = mapRequest(row);
      const admin = ctx.role === "admin";
      const rejected = row.status === "rejected";
      const canResubmit =
        rejected &&
        Boolean(row.within_resubmit) &&
        Boolean(row.process_active) &&
        Boolean(request.snapshot) &&
        (admin || request.submitter === ctx.userId || owner === ctx.userId);
      if (rejected && !canResubmit && request.snapshot?.editRejected !== false) return null;
      const active = rejected ? [] : (request.openSteps ?? [request.step]);
      const assignments = active.length
        ? rowsOf(
            await tx.execute(sql`SELECT a.step, a.user_id, u.name
        FROM approval_request_approvers a JOIN users u ON u.id = a.user_id
        WHERE a.organization_id = ${ctx.orgId} AND a.request_id = ${request.id}
          AND a.step = ANY(${pgTextArray(active.map(String))}::int[]) AND a.state = 'pending'
        ORDER BY a.step, u.name, a.user_id`),
          )
        : [];
      const ref = (row: Row) => ({ id: String(row.user_id), name: String(row.name ?? "") });
      const approvers = [
        ...new Map(assignments.map((row) => [String(row.user_id), ref(row)])).values(),
      ];
      const isApprover = approvers.some(({ id }) => id === ctx.userId);
      const policy = request.snapshot?.approverEdit;
      const editableFields =
        !rejected && !admin && isApprover && policy?.kind === "fields"
          ? policy.fields.filter((field) => !hidden.has(field))
          : undefined;
      return {
        requestId: request.id,
        processName: String(row.process_name),
        submittedAt: request.submittedAt,
        approvers,
        canEdit:
          editableFields?.length !== 0 &&
          mayEditApproval(
            request.snapshot,
            rejected ? "rejected" : "pending",
            admin,
            isApprover,
            editableFields,
          ),
        canDelete: rejected || admin,
        ...(request.snapshot
          ? {
              rulePosition: request.snapshot.position,
              ...(!request.snapshot.legacy
                ? {
                    stages: active.map((step) => ({
                      step,
                      name: request.snapshot?.steps[step - 1]?.name ?? "",
                      approvers: assignments.filter((row) => Number(row.step) === step).map(ref),
                    })),
                  }
                : {}),
            }
          : {}),
        ...(rejected ? { status: "rejected", canResubmit } : {}),
        ...(editableFields ? { editableFields } : {}),
      };
    });
  }

  async afterWrite(ctx: OrgContext, event: RecordWriteEvent): Promise<void> {
    await this.submitWrites(ctx, [event]);
    await this.runSubmissionActions(ctx, event);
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
    // Hold these definitions until their requests are stored. A concurrent archive must then
    // see and close any request created from the definition it just archived.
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
    const rejected = new Map(
      rowsOf(
        await tx.execute(sql`
      SELECT latest.record_module, latest.record_id, latest.process_id
      FROM (
        SELECT DISTINCT ON (record_module, record_id)
          record_module, record_id, process_id, status, rule_snapshot
        FROM approval_requests WHERE organization_id = ${ctx.orgId} AND kind = 'approval'
          AND record_id = ANY(${pgTextArray(recordIds)}::text[])
        ORDER BY record_module, record_id, submitted_at DESC, id DESC
      ) latest
      WHERE latest.status = 'rejected' AND latest.rule_snapshot IS NOT NULL
        AND latest.rule_snapshot->>'legacy' IS DISTINCT FROM 'true'`),
      ).map((row) => [`${row.record_module}:${row.record_id}`, String(row.process_id)]),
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
      const retry = rejected.get(key);
      // A correction can be saved before the user explicitly resubmits the rejected process.
      const match = matchingProcess(
        processes,
        event,
        retry ? [...decided, retry] : decided,
        timeZone,
      );
      if (match) open.set(key, await this.submit(tx, ctx, match.process, event, match.snapshot));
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
    snapshot: RuleSnapshot | null,
    resubmittedFrom: string | null = null,
  ): Promise<RequestRow> {
    if (snapshot && !snapshot.legacy) {
      snapshot = await this.freezeActions(tx, ctx.orgId, snapshot);
      const stages: string[][] = [];
      for (const step of snapshot.steps)
        stages.push(await this.resolveApprovers(tx, ctx.orgId, step, event));
      snapshot = { ...snapshot, resolvedApprovers: stages };
    }
    const opening = snapshot && !snapshot.legacy ? initialStages(snapshot) : null;
    const status = process.kind === "review" ? "waiting_review" : "pending";
    const created = rowsOf(
      await tx.execute(
        sql`INSERT INTO approval_requests (organization_id, process_id, kind, record_module, record_id,
              record_label, submitter_user_id, current_step, status, rule_snapshot, open_steps, resubmitted_from)
            VALUES (${ctx.orgId}, ${process.id}, ${process.kind}, ${event.module}, ${event.record.id},
              ${event.label.slice(0, 500)}, ${ctx.userId}, 1, ${status},
              ${snapshot ? JSON.stringify(snapshot) : null}::jsonb,
              ${opening ? pgTextArray(opening.map(String)) : null}::int[], ${resubmittedFrom})
            RETURNING *`,
      ),
    )[0];
    if (!created) throw new Error("Request insert returned no row");
    const request = mapRequest(created);
    if (opening && snapshot) {
      await this.logAction(
        tx,
        ctx.orgId,
        request.id,
        1,
        ctx.userId,
        "submitted",
        null,
        null,
        submissionId(event),
      );
      const actions: ActionItem[] = [];
      const advanced = await this.openStages(tx, ctx, request, opening, ctx.userId, actions);
      await this.storeActions(tx, ctx, request, actions);
      return advanced;
    }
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
    } else if (kind === "record_owner" || kind === "user_field") {
      const ref =
        kind === "record_owner"
          ? ownerOf(event.record.fields)
          : userIdOf(event.record.fields[step.approvers.field ?? ""]);
      if (ref && isUuid(ref))
        ids = rowsOf(
          await tx.execute(sql`SELECT user_id FROM memberships
          WHERE organization_id = ${orgId} AND user_id = ${ref}`),
        ).map((row) => String(row.user_id));
    } else if (kind === "hierarchy") {
      ids =
        (await this.directory.hierarchy?.(
          tx,
          orgId,
          ownerOf(event.record.fields),
          step.approvers.levels ?? 1,
        )) ?? [];
    } else {
      ids = await this.directory.ownerManagers(tx, orgId, ownerOf(event.record.fields));
    }
    // Nobody outside a team module decides about its records (ADR 0046).
    const selected = await mayHearOf(tx, orgId, event.module, [...new Set(ids)]);
    if (kind !== "hierarchy") return selected;
    const members = new Set(
      rowsOf(
        await tx.execute(sql`SELECT user_id FROM memberships
      WHERE organization_id = ${orgId} AND user_id = ANY(${pgTextArray(selected.filter(isUuid))}::uuid[])`),
      ).map((row) => String(row.user_id)),
    );
    return selected.filter((id) => members.has(id));
  }

  /**
   * Moves the request to `step` and assigns its approvers. A step without approvers stays
   * pending with a resolution error for an administrator to recall; it never auto-approves.
   */
  private async openStep(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    process: Pick<ApprovalProcess, "kind">,
    step: number,
    approvers: readonly string[],
    actorId: string,
  ): Promise<void> {
    if (!request.openSteps)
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
            ON CONFLICT (organization_id, request_id, step, user_id) DO UPDATE SET state = 'pending', delegated_from_user_id = NULL`,
      );
    }
    await this.notifications.notify(tx, ctx.orgId, {
      recipients: approvers,
      kind: process.kind === "review" ? "review_assigned" : "approval_assigned",
      subject: subjectOf(next),
      actorUserId: actorId,
    });
  }

  /** Freeze saved definitions with their library identity for the execution log. */
  private async freezeActions(
    tx: Transaction,
    orgId: string,
    rule: RuleSnapshot,
  ): Promise<RuleSnapshot> {
    const actions = [
      ...rule.onApprove,
      ...rule.onReject,
      ...rule.steps.flatMap((step) => step.onApprove ?? []),
    ];
    const ids = [
      ...new Set(actions.flatMap((action) => (action.kind === "saved" ? [action.actionId] : []))),
    ];
    const stored = await resolveActions(
      tx,
      orgId,
      ids.map((actionId) => ({ kind: "saved", actionId })),
    );
    const savedActions = Object.fromEntries(
      stored.flatMap((step) => {
        const id = step.saved?.id ?? (step.action.kind === "saved" ? step.action.actionId : null);
        return id ? [[id, step] as const] : [];
      }),
    );
    const allowed = (actions: ActionItem[], kinds: readonly string[]) =>
      actions.filter((action) => {
        const frozen = action.kind === "saved" ? savedActions[action.actionId]?.action : action;
        return frozen?.kind === "saved" || (frozen !== undefined && kinds.includes(frozen.kind));
      });
    return {
      ...rule,
      savedActions,
      onApprove: allowed(rule.onApprove, FINAL_ACTION_KINDS),
      onReject: allowed(rule.onReject, FINAL_ACTION_KINDS),
      steps: rule.steps.map((step) => ({
        ...step,
        onApprove: allowed(step.onApprove ?? [], ["field_update"]),
      })),
    };
  }

  private async storeActions(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    actions: ActionItem[],
  ) {
    const frozen = actions.map(
      (action): RunAction =>
        action.kind === "saved"
          ? (request.snapshot?.savedActions?.[action.actionId] ?? {
              action,
              state: "failed",
              reason: "action_gone",
            })
          : { action, state: "pending" },
    );
    return this.deps.storeActions?.(
      tx,
      ctx,
      {
        requestId: request.id,
        processId: request.processId,
        module: request.module,
        recordId: request.recordId,
        label: request.label,
        name: request.snapshot?.processName ?? "",
      },
      String(request.revision).padStart(10, "0"),
      frozen,
    );
  }

  private async runSubmissionActions(ctx: OrgContext, event: RecordWriteEvent) {
    if (!this.deps.runActions) return;
    const actionId = submissionId(event);
    if (!actionId) return;
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`
      SELECT run.id FROM automation_runs run JOIN approval_actions a
        ON a.organization_id = run.organization_id AND a.request_id = run.approval_request_id
      WHERE a.organization_id = ${ctx.orgId} AND a.id = ${actionId}
        AND run.event_key = '0000000000' AND run.status = 'pending'`),
      ),
    );
    for (const row of rows) await this.runCommitted(ctx, String(row.id));
  }

  private async runCommitted(ctx: OrgContext, runId: string) {
    const work = () =>
      outsideOrg(async () => this.deps.runActions?.(ctx.orgId, runId)).then(() => {});
    const defer = afterOrgTransaction();
    if (defer) defer(work);
    else await work().catch((error) => console.error("Approval action run failed", error));
  }

  private async saveOpenStages(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    open: number[],
  ) {
    await tx.execute(sql`UPDATE approval_requests SET open_steps = ${pgTextArray(open.map(String))}::int[],
      approved_steps = ${pgTextArray(request.approvedSteps.map(String))}::int[],
      reopened_at_revision = ${request.reopenedAt},
      current_step = ${open[0] ?? request.step}
      WHERE organization_id = ${ctx.orgId} AND id = ${request.id}`);
  }

  /** Assign newly opened stages and advance past empty ones, recording each automatic approval. */
  private async openStages(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    open: number[],
    actor: string,
    actions: ActionItem[],
    newlyOpened = open,
  ): Promise<RequestRow> {
    const rule = request.snapshot;
    if (!rule) throw new Error("Missing rule snapshot");
    const candidates = [...new Set(rule.resolvedApprovers?.flat() ?? [])].filter(isUuid);
    const members = new Set(
      rowsOf(
        await tx.execute(sql`SELECT user_id FROM memberships
      WHERE organization_id = ${ctx.orgId} AND user_id = ANY(${pgTextArray(candidates)}::uuid[])
      FOR KEY SHARE`),
      ).map((row) => String(row.user_id)),
    );
    const readers = new Set(await mayHearOf(tx, ctx.orgId, request.module, [...members]));
    const assignments = new Map(
      (rule.resolvedApprovers ?? []).map((ids, index) => [
        index + 1,
        ids.filter((id) => readers.has(id)),
      ]),
    );
    const opening = stageOpeningOrder(rule.flow, newlyOpened, assignments);
    const approved = [...request.approvedSteps];
    let last = request.step;
    while (open.length && opening.length) {
      const stage = opening.shift() as number;
      const step = rule.steps[stage - 1];
      const users = assignments.get(stage) ?? [];
      if (users.length) {
        await this.openStep(tx, ctx, request, { kind: "approval" }, stage, users, actor);
        continue;
      }
      await this.logAction(tx, ctx.orgId, request.id, stage, null, "auto_approved", null, null);
      last = stage;
      approved.push(stage);
      actions.push(...(step?.onApprove ?? []));
      open = advanceStages(rule, open, stage);
      if (rule.flow === "sequential" && open[0]) opening.push(open[0]);
    }
    const next = { ...request, openSteps: open, approvedSteps: approved, step: open[0] ?? last };
    await this.saveOpenStages(tx, ctx, next, open);
    if (open.length) return next;
    await this.finishRule(tx, ctx, next, "approved", actor, actions);
    return { ...next, status: "approved" };
  }

  private async finishRule(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    outcome: "approved" | "rejected",
    actor: string,
    actions: ActionItem[],
  ) {
    await tx.execute(sql`UPDATE approval_request_approvers SET state = 'skipped'
      WHERE organization_id = ${ctx.orgId} AND request_id = ${request.id} AND state = 'pending'`);
    await this.saveOpenStages(tx, ctx, request, []);
    const rule = request.snapshot;
    actions.push(...(outcome === "approved" ? (rule?.onApprove ?? []) : (rule?.onReject ?? [])));
    await this.finalize(
      tx,
      ctx,
      request,
      { kind: "approval", onApprove: [], onReject: [] },
      outcome,
      actor,
      [],
    );
  }

  private async finalize(
    tx: Transaction,
    ctx: OrgContext,
    request: RequestRow,
    process: Pick<ApprovalProcess, "kind" | "onApprove" | "onReject">,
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
            target_user_id, review_fields, reject_reasons, reject_reason_names, acted_at)
          VALUES (${orgId}, coalesce(${id}::uuid, uuidv7()), ${requestId}, ${step}, ${actor}, ${action}, ${comment},
            ${target}, ${review && JSON.stringify(review.fields)}::jsonb, ${review && pgTextArray(review.reasons.map(({ id: reason }) => reason))}::text[],
            ${review && namesOf(review.reasons)}::jsonb, clock_timestamp())`,
    );
  }

  // ---------------------------------------------------------------- queue

  async counts(
    ctx: OrgContext,
  ): Promise<Record<"blueprint" | "approval" | "review" | "image_validation", number>> {
    return withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT r.kind, count(DISTINCT r.id)::int AS n
              FROM approval_request_approvers a
              JOIN approval_requests r ON r.organization_id = a.organization_id AND r.id = a.request_id
              WHERE a.organization_id = ${ctx.orgId} AND a.user_id = ${ctx.userId}
                AND a.state = 'pending' AND ${PENDING_STAGE} AND r.status IN ${OPEN_SQL}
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
            AND ${exact ? sql`true` : status === "pending" ? sql`a.state = 'pending' AND ${PENDING_STAGE} AND r.status <> 'waiting_rereview'` : sql`a.state IN ('approved', 'rejected', 'delegated')`})`;
      const rows = rowsOf(
        await tx.execute(
          sql`SELECT ${LIST_COLUMNS} ${LIST_JOINS}
              WHERE r.organization_id = ${ctx.orgId} AND r.kind = ${params.type} ${mayLeave}
                AND ${exact ? sql`r.status = ${status}` : status === "pending" ? sql`r.status IN ${OPEN_SQL}` : sql`(r.status NOT IN ${OPEN_SQL} OR ${scope === "mine" ? sql`true` : sql`false`})`}
                AND ${scope === "mine" ? mine : sql`true`}
                AND ${openModule(await this.closedFor(ctx))}
                ${params.module ? sql`AND r.record_module = ${params.module}` : sql``}
                ${recordLike ? sql`AND r.record_label ILIKE ${recordLike}` : sql``}
                ${processLike ? sql`AND ${PROCESS_NAME} ILIKE ${processLike}` : sql``}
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
  ): Promise<{ pending: boolean; stages: number[]; involved: boolean; admin: boolean } | null> {
    if ((await this.closedFor(ctx)).includes(request.module)) return null;
    const admin = await isAdmin(tx, ctx);
    const rows = rowsOf(
      await tx.execute(
        sql`SELECT step, state FROM approval_request_approvers
            WHERE organization_id = ${ctx.orgId} AND request_id = ${request.id} AND user_id = ${ctx.userId}`,
      ),
    );
    const active = request.openSteps ?? [request.step];
    const stages = rows
      .flatMap((row) =>
        row.state === "pending" && active.includes(Number(row.step)) ? [Number(row.step)] : [],
      )
      .sort((a, b) => a - b);
    const pending = stages.length > 0;
    const involved = rows.length > 0 || request.submitter === ctx.userId;
    if (!admin && !involved) return null;
    return { pending, stages, involved, admin };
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
              AND a.request_id = r.id AND ${PENDING_STAGE}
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
          sql`SELECT ${LIST_COLUMNS} ${LIST_JOINS}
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
    const steps = (header.steps ?? []) as ProcessStep[];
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
        ...(request.openSteps
          ? {
              status: stageStatus(request, index + 1),
            }
          : {}),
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
      ...(request.openSteps
        ? {
            decisionStages: open ? relation.stages : [],
            revision: request.revision,
            ...(request.snapshot ? { rejectionScope: request.snapshot.rejectionScope } : {}),
          }
        : {}),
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
    let runId: string | null | undefined;
    await withOrg(ctx, async (tx) => {
      const loaded = await this.loadRequest(tx, ctx, id, true);
      let request = loaded;
      const relation = await this.relation(tx, ctx, request);
      if (!relation) throw new NotFoundError();
      if (!OPEN.includes(request.status))
        throw new ConflictError("This request is already closed.");
      const stored = await this.loadProcess(tx, ctx, request.processId);
      const rule = request.snapshot;
      const process = rule
        ? {
            ...stored,
            steps: rule.steps,
            onApprove: rule.onApprove.filter((action) => action.kind === "field_update"),
            onReject: rule.onReject.filter((action) => action.kind === "field_update"),
          }
        : stored;
      const comment = input.comment ? input.comment : null;
      if (action === "recall") {
        if (!relation.admin && request.submitter !== ctx.userId) throw new ForbiddenError();
        await tx.execute(
          sql`UPDATE approval_request_approvers SET state = 'skipped'
              WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND state = 'pending'`,
        );
        await tx.execute(
          sql`UPDATE approval_requests SET status = 'recalled', decided_at = now(),
                open_steps = CASE WHEN open_steps IS NULL THEN NULL ELSE ARRAY[]::integer[] END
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
      const stage =
        input.step ??
        (relation.stages.length === 1 && (!request.openSteps || process.steps.length === 1)
          ? relation.stages[0]
          : undefined);
      if (stage === undefined || !relation.stages.includes(stage))
        throw new ValidationError({
          step: [errorText("approvalChooseStage", "Choose one of your open stages.")],
        });
      if (
        input.revision !== undefined &&
        (input.revision > request.revision || input.revision < request.reopenedAt)
      )
        throw new ConflictError(
          errorText("approvalDecisionStale", "This request changed. Reload it before deciding."),
        );
      request = { ...request, step: stage, revision: request.revision + 1 };
      if (request.openSteps)
        await tx.execute(sql`UPDATE approval_requests SET decision_revision = ${request.revision}
        WHERE organization_id = ${ctx.orgId} AND id = ${request.id}`);
      const step = process.steps[stage - 1];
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
      const stepDone =
        action === "reject" ||
        (step.rule === "any" && step.approvers.kind !== "hierarchy") ||
        remaining === 0;
      if (!stepDone) return;
      await tx.execute(
        sql`UPDATE approval_request_approvers SET state = 'skipped'
            WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step = ${request.step}
              AND state = 'pending'`,
      );
      if (rule && request.openSteps) {
        const actions: ActionItem[] = [];
        if (action === "reject") {
          const target = rejectionTarget(rule, stage, input.returnTo);
          if (target === null)
            throw new ValidationError({
              returnTo: [
                errorText("approvalChooseReturn", "Choose a previous stage or end the request."),
              ],
            });
          if (target === 0)
            await this.finishRule(tx, ctx, request, "rejected", ctx.userId, actions);
          else {
            // Forget assignments at the returned stages, including delegates, while keeping history.
            await tx.execute(sql`UPDATE approval_request_approvers SET state = 'skipped'
              WHERE organization_id = ${ctx.orgId} AND request_id = ${id} AND step >= ${target}`);
            request = {
              ...request,
              approvedSteps: request.approvedSteps.filter((step) => step < target),
              reopenedAt: request.revision,
            };
            const opening = initialStages(rule, target);
            const open = [...(request.openSteps ?? []).filter((step) => step < target), ...opening];
            await this.openStages(tx, ctx, request, open, ctx.userId, actions, opening);
          }
        } else {
          const open = advanceStages(rule, request.openSteps, stage);
          request = { ...request, approvedSteps: [...request.approvedSteps, stage] };
          actions.push(...(step.onApprove ?? []));
          if (!open.length)
            await this.finishRule(tx, ctx, request, "approved", ctx.userId, actions);
          else if (rule.flow === "sequential")
            await this.openStages(tx, ctx, request, open, ctx.userId, actions);
          else await this.saveOpenStages(tx, ctx, request, open);
        }
        runId = await this.storeActions(tx, ctx, request, actions);
      } else if (action === "reject") {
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
    if (runId) await this.runCommitted(ctx, runId);
    const defer = afterOrgTransaction();
    for (const work of later) {
      if (defer) defer(work);
      else
        await outsideOrg(work).catch((error) =>
          console.error("Work after a decision failed", error),
        );
    }
    return this.detail(ctx, id);
  }

  async resubmit(ctx: OrgContext, module: string, recordId: string, expectedId: string) {
    const records = this.deps.systemRecords?.(ctx);
    if (!records) throw new NotFoundError();
    const record = await records.get(module, recordId);
    if (!isUuid(expectedId)) throw new NotFoundError();
    let runId: string | null | undefined;
    await withOrg(ctx, async (tx) => {
      const row = rowsOf(
        await tx.execute(sql`SELECT r.*, r.decided_at >= now() - interval '180 days' AS within_resubmit
        FROM approval_requests r WHERE r.organization_id = ${ctx.orgId}
          AND r.record_module = ${module} AND r.record_id = ${record.id} AND r.kind = 'approval'
        ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1 FOR UPDATE`),
      )[0];
      if (
        !row ||
        row.id !== expectedId ||
        row.status !== "rejected" ||
        !row.within_resubmit ||
        !row.rule_snapshot
      )
        throw new ConflictError(
          errorText("approvalResubmitExpired", "This approval can no longer be resubmitted."),
        );
      const previous = mapRequest(row);
      const later =
        await tx.execute(sql`SELECT 1 FROM approval_requests WHERE organization_id = ${ctx.orgId}
        AND record_module = ${module} AND record_id = ${recordId}
        AND (status IN ${OPEN_SQL} OR (submitted_at, id) > (
          SELECT submitted_at, id FROM approval_requests WHERE organization_id = ${ctx.orgId}
            AND id = ${previous.id}
        ))
        LIMIT 1`);
      if (later.rows.length)
        throw new ConflictError(
          errorText("approvalResubmitExpired", "This approval can no longer be resubmitted."),
        );
      if (
        ctx.userId !== previous.submitter &&
        ctx.userId !== ownerOf(record.fields) &&
        ctx.role !== "admin"
      )
        throw new ForbiddenError();
      const process = await this.loadProcess(tx, ctx, previous.processId, true);
      if (!process.active || !process.rules || row.closed_from_status)
        throw new ConflictError(
          errorText("approvalResubmitUnavailable", "This approval process is unavailable."),
        );
      const event: RecordWriteEvent = {
        module,
        record,
        label: recordLabel(record) ?? previous.label,
        kind: "edit",
        previous: record,
      };
      const match = matchingProcess(
        [{ ...process, trigger: "create_or_edit" }],
        event,
        [],
        ctx.orgTimeZone ?? (await zoneOf(tx, ctx.orgId)),
      );
      if (!match?.snapshot)
        throw new ConflictError(
          errorText("approvalResubmitNoMatch", "The record no longer matches this process."),
        );
      const request = await this.submit(tx, ctx, process, event, match.snapshot, previous.id);
      const [run] = rowsOf(
        await tx.execute(sql`SELECT id FROM automation_runs
        WHERE organization_id = ${ctx.orgId} AND approval_request_id = ${request.id}`),
      );
      runId = run ? String(run.id) : null;
    });
    if (runId) await this.runCommitted(ctx, runId);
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
    activeOnly = false,
  ): Promise<ApprovalProcess> {
    const row = rowsOf(
      await tx.execute(
        sql`SELECT * FROM approval_processes WHERE organization_id = ${ctx.orgId} AND id = ${id}
          ${activeOnly ? sql`AND active AND deleted_at IS NULL FOR SHARE` : sql``}`,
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
                r.record_id, r.record_label, ${PROCESS_NAME} AS process_name, r.rule_snapshot->>'position' AS rule_position,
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
          ...(row.rule_position ? { rulePosition: Number(row.rule_position) } : {}),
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
          "auto_approved",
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

function stageStatus(
  request: RequestRow,
  stage: number,
): "waiting" | "approved" | "closed" | "upcoming" {
  if (request.status === "pending" && request.openSteps?.includes(stage)) return "waiting";
  if (request.approvedSteps.includes(stage)) return "approved";
  return request.status === "pending" ? "upcoming" : "closed";
}
