import { schema } from "@crm/db";
import { and, eq, lte, sql } from "drizzle-orm";
import { can, canOnRecord, fieldAccess } from "../access/evaluate";
import type { AccessSnapshot } from "../access/types";
import { outgoingFields } from "../compliance/limits";
import { databaseNow } from "../database";
import { ForbiddenError, isAppError, NotFoundError } from "../errors";
import {
  type Job,
  JobCatalog,
  type JobDefinition,
  JobExecutionError,
  type JobFence,
  type JobQueue,
  jobKey,
} from "../jobs";
import type { OutboxOptions } from "../mail/outbox";
import { createMailOutbox } from "../mail/outbox";
import { mailSendingRefusal } from "../mail/recipient-policy";
import { automaticSender } from "../mail/sender-policy";
import type { MailRepository } from "../mail/types";
import type { RecordData, RecordService } from "../records";
import { recordTerritories } from "../records/access-policy";
import { listedAccess } from "../records/deal-team";
import { createFixtureRecordService } from "../records/fixture";
import { isOptedOut, isRestricted } from "../records/restrictions";
import type { WriteOrigin } from "../records/write-observer";
import {
  getOrganizationTimeZone,
  organizationSystemContext,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { callToMake, computeDueAt, dueDateAfter } from "./delays";
import { evaluateExitRules } from "./exit-rules";
import type {
  CadenceCallStep,
  CadenceEmailStep,
  CadenceExitRule,
  CadenceModule,
  CadenceStep,
  CadenceTaskStep,
} from "./types";

export interface CadenceWorkerDeps {
  recordService?: RecordService;
  /** Record service acting as the given cadence; a worker serves many organizations. */
  recordServiceFor?: (
    ctx: OrgContext,
    cadence: { id: string; name: string; versionId: string; module: string },
    /** What its writes cause was asked for when the step came due. */
    cause: WriteOrigin,
  ) => RecordService;
  mailRepository?: MailRepository;
  outboxOptions?: OutboxOptions;
  accessSnapshotProvider: (ctx: OrgContext, userId: string) => Promise<AccessSnapshot>;
  timeZone?: string;
  jobQueue?: JobQueue;
  /** Tells the owner of the record how a cadence ended (ADR 0039); joins the transaction. */
  signal?: (
    orgId: string,
    source: "cadence_finished" | "cadence_left",
    enrollment: { id: string; generation: number; recordModule: string; recordId: string },
  ) => Promise<void>;
  /** Clock of the worker; tests inject their own. */
  now?: () => Date;
}

/**
 * Queues the enrollment's next step for its due time, in the caller's transaction. The key holds
 * the generation, so pausing, resuming or re-publishing never revives an older job.
 */
export async function scheduleCadenceStep(
  queue: JobQueue | undefined,
  enrollment: {
    id: string;
    organizationId: string;
    state: string;
    generation: number;
    nextStepId: string | null;
    nextDueAt: Date | null;
  },
): Promise<void> {
  if (!queue || enrollment.state !== "active" || !enrollment.nextStepId || !enrollment.nextDueAt)
    return;
  await queue.enqueue(
    { organizationId: enrollment.organizationId },
    {
      kind: CADENCE_STEP_JOB_KIND,
      payloadVersion: CADENCE_STEP_JOB_VERSION,
      payload: {
        enrollmentId: enrollment.id,
        stepId: enrollment.nextStepId,
        cadenceGeneration: String(enrollment.generation),
      },
      idempotencyKey: jobKey(
        "cadence-step",
        enrollment.id,
        enrollment.nextStepId,
        enrollment.generation,
      ),
      runAt: enrollment.nextDueAt.getTime(),
    },
  );
}

export interface ExecuteStepParams {
  enrollmentId: string;
  stepId: string;
  generation: number;
  jobFence?: JobFence;
  deps?: CadenceWorkerDeps;
}

export type StepExecutionResult =
  | { status: "completed"; stepId: string; outcome: "completed" }
  | { status: "skipped"; stepId: string; outcome: "skipped"; reason: string }
  | { status: "exited"; rule: string }
  | { status: "aborted"; reason: string };

/**
 * Executes a single due step for an enrollment under row locking and job fence.
 * Re-checks user access, evaluates exit rules before step execution, and updates generation.
 */
/** Whether the record service would show this member the record. */
async function readableBy(
  ctx: OrgContext,
  snapshot: AccessSnapshot,
  module: string,
  id: string,
): Promise<boolean> {
  const records = createFixtureRecordService(
    { ...ctx, userId: snapshot.userId, role: "member" },
    { access: async () => snapshot },
  );
  try {
    await records.get(module, id);
    return true;
  } catch (error) {
    if (isAppError(error)) return false;
    throw error;
  }
}

export async function executeCadenceStep(
  ctx: OrgContext,
  params: ExecuteStepParams,
): Promise<StepExecutionResult> {
  const timeZone = params.deps?.timeZone ?? (await getOrganizationTimeZone(ctx.orgId));
  return withOrg(ctx, async (tx) => {
    // The next step is due by the clock that also says since when mail may leave.
    const now = params.deps?.now?.() ?? (await databaseNow(tx));
    // 0. Job fence validation (ADR 0019 §6, ADR 0013 §3)
    if (params.jobFence) {
      if (params.jobFence.organizationId !== ctx.orgId) {
        return { status: "aborted", reason: "fence_tenant_mismatch" };
      }
      if (!params.jobFence.id || !params.jobFence.lockedBy || !params.jobFence.leaseToken) {
        return { status: "aborted", reason: "invalid_job_fence" };
      }
      if (params.deps?.jobQueue) {
        const stillLeased = await params.deps.jobQueue.renew(params.jobFence, 60000);
        if (!stillLeased) {
          return { status: "aborted", reason: "fence_lease_lost" };
        }
      }
    }

    // 1. Lock the enrollment row FOR UPDATE (ADR 0019 §6)
    const [enrollment] = await tx
      .select()
      .from(schema.cadenceEnrollments)
      .where(
        and(
          eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
          eq(schema.cadenceEnrollments.id, params.enrollmentId),
        ),
      )
      .for("update");

    if (!enrollment) {
      return { status: "aborted", reason: "enrollment_not_found" };
    }

    // Require active state and exact generation match
    if (enrollment.state !== "active") {
      return { status: "aborted", reason: `enrollment_${enrollment.state}` };
    }

    if (enrollment.generation !== params.generation) {
      return { status: "aborted", reason: "generation_mismatch" };
    }

    if (enrollment.nextStepId !== params.stepId) {
      return { status: "aborted", reason: "step_mismatch" };
    }

    // 2. Check if cadence is active
    const [cadence] = await tx
      .select()
      .from(schema.cadences)
      .where(
        and(
          eq(schema.cadences.organizationId, ctx.orgId),
          eq(schema.cadences.id, enrollment.cadenceId),
        ),
      );

    if (cadence?.status !== "active") {
      // Deactivated cadence stops scheduled actions
      return { status: "aborted", reason: "cadence_inactive" };
    }

    const recordService =
      params.deps?.recordServiceFor?.(
        ctx,
        {
          id: cadence.id,
          name: cadence.name,
          versionId: enrollment.versionId,
          module: enrollment.recordModule,
        },
        { askedAt: enrollment.nextDueAt?.toISOString() ?? "" },
      ) ?? params.deps?.recordService;

    // 3. Idempotency: verify step has not already run for this (enrollmentId, stepId, generation)
    const [existingRun] = await tx
      .select({ id: schema.cadenceStepRuns.id })
      .from(schema.cadenceStepRuns)
      .where(
        and(
          eq(schema.cadenceStepRuns.organizationId, ctx.orgId),
          eq(schema.cadenceStepRuns.enrollmentId, enrollment.id),
          eq(schema.cadenceStepRuns.stepId, params.stepId),
          eq(schema.cadenceStepRuns.generation, params.generation),
        ),
      );

    if (existingRun) {
      return { status: "aborted", reason: "already_executed" };
    }

    // 4. Load the cadence version
    const [version] = await tx
      .select()
      .from(schema.cadenceVersions)
      .where(
        and(
          eq(schema.cadenceVersions.organizationId, ctx.orgId),
          eq(schema.cadenceVersions.id, enrollment.versionId),
        ),
      );

    if (!version) {
      return { status: "aborted", reason: "version_not_found" };
    }

    const steps = (version.steps as CadenceStep[]) ?? [];
    const exitRules = (version.exitRules as CadenceExitRule[]) ?? [];

    const currentStepIndex = steps.findIndex((s) => s.id === params.stepId);
    if (currentStepIndex === -1) {
      return { status: "aborted", reason: "step_not_found" };
    }
    const currentStep = steps[currentStepIndex] as CadenceStep;

    // Fetch the target record if record service is provided
    let record: RecordData | null = null;
    if (recordService) {
      try {
        record = await recordService.get(enrollment.recordModule, enrollment.recordId);
      } catch (error) {
        // Only a record that is gone ends the enrollment; any other failure is retried.
        if (!(error instanceof NotFoundError)) throw error;
        await tx
          .update(schema.cadenceEnrollments)
          .set({
            state: "exited",
            reason: "record_missing",
            generation: sql`${schema.cadenceEnrollments.generation} + 1`,
            nextStepId: null,
            nextDueAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
              eq(schema.cadenceEnrollments.id, enrollment.id),
            ),
          );
        return { status: "exited", rule: "record_missing" };
      }
    }

    // 5. Exit rules: evaluated before every step and win over simultaneous step (ADR 0019 §6, spec C3)
    if (record && exitRules.length > 0) {
      const matchedExitRule = await evaluateExitRules(exitRules, {
        record,
        orgId: ctx.orgId,
        timeZone,
        recordModule: enrollment.recordModule as CadenceModule,
        recordId: enrollment.recordId,
        enrollmentCreatedAt: enrollment.createdAt,
        mailViewerId: enrollment.enrolledBy,
        recordService,
        mailRepository: params.deps?.mailRepository,
      });

      if (matchedExitRule) {
        await tx
          .update(schema.cadenceEnrollments)
          .set({
            state: "exited",
            reason: `exit_rule:${matchedExitRule.kind}`,
            generation: sql`${schema.cadenceEnrollments.generation} + 1`,
            nextStepId: null,
            nextDueAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
              eq(schema.cadenceEnrollments.id, enrollment.id),
            ),
          );
        await params.deps?.signal?.(ctx.orgId, "cadence_left", enrollment);
        return { status: "exited", rule: matchedExitRule.kind };
      }
    }

    // 6. Check that enrolling user is active and has the required right (ADR 0019 §6)
    // "before each effect re-check the user is active and has the right, else step skipped reason actor_lost_access"
    const [membership] = await tx
      .select({
        role: schema.memberships.role,
      })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, enrollment.enrolledBy),
        ),
      );

    let hasRight = Boolean(
      membership && (membership.role === "admin" || membership.role === "member"),
    );

    if (hasRight) {
      if (!params.deps?.accessSnapshotProvider) {
        hasRight = false;
      } else {
        const snapshot = await params.deps.accessSnapshotProvider(ctx, enrollment.enrolledBy);
        if (currentStep.kind === "email") {
          const ownerId = record ? (record.fields.Owner as string | undefined) : undefined;
          const canRead = canOnRecord(
            snapshot,
            enrollment.recordModule,
            "view",
            ownerId,
            record ? recordTerritories(enrollment.recordModule, record.fields) : undefined,
            (record &&
              listedAccess(enrollment.recordModule, record.fields, enrollment.enrolledBy)) ??
              undefined,
          );
          // A record can also be open to them by itself, for example because it is shared.
          if (
            !canRead &&
            !(
              can(snapshot, enrollment.recordModule, "view") &&
              (await readableBy(ctx, snapshot, enrollment.recordModule, enrollment.recordId))
            )
          )
            hasRight = false;
          if (
            fieldAccess(snapshot, enrollment.recordModule, "Email") === "hidden" ||
            (snapshot.profileKind !== "administrator" &&
              !snapshot.permissions.email?.send.some(
                (module) => module === enrollment.recordModule,
              ))
          )
            hasRight = false;
        } else if (currentStep.kind === "task") {
          if (!can(snapshot, "Tasks", "create")) hasRight = false;
        } else if (currentStep.kind === "call") {
          if (!can(snapshot, "Calls", "create")) hasRight = false;
        }
      }
    }

    let outcome: "completed" | "skipped" = "completed";
    let outcomeReason: string | null = null;
    let created: { module: string; id: string } | null = null;

    if (!hasRight) {
      outcome = "skipped";
      outcomeReason = "actor_lost_access";
    } else {
      // 7. Execute the effect under job fence with idempotency key (ADR 0019 §6, ADR 0013 §3)
      if (params.jobFence && params.deps?.jobQueue) {
        const stillLeased = await params.deps.jobQueue.renew(params.jobFence, 60000);
        if (!stillLeased) {
          return { status: "aborted", reason: "fence_lease_lost" };
        }
      }

      const idempotencyKey = `cadence-${enrollment.id}-${currentStep.id}-${enrollment.generation}`;
      try {
        if (currentStep.kind === "email") {
          const writer: OrgContext = {
            ...ctx,
            userId: enrollment.enrolledBy,
            role: membership?.role === "admin" ? "admin" : "member",
            accessVersion: undefined,
          };
          const email = record
            ? (await outgoingFields(writer, enrollment.recordModule, record, "external"))?.Email
            : undefined;
          if (typeof email !== "string" || !email) {
            outcome = "skipped";
            outcomeReason = "missing_email";
          } else if (!params.deps?.outboxOptions) {
            outcome = "skipped";
            outcomeReason = "no_mail_account";
          } else {
            const requestedAt = enrollment.nextDueAt?.toISOString();
            const outbox = createMailOutbox(writer, {
              ...params.deps.outboxOptions,
              ...(requestedAt ? { requestedAt } : {}),
            });
            // Said before anything about the sender.
            await params.deps.outboxOptions.recipientGuard?.([{ address: email }], ctx.orgId, {
              at: requestedAt,
            });
            const mailRepo = params.deps.mailRepository ?? params.deps.outboxOptions.repository;
            const sender = await automaticSender(
              mailRepo,
              ctx.orgId,
              enrollment.enrolledBy,
              async () => {
                const [user] = await tx
                  .select({ email: schema.users.email })
                  .from(schema.users)
                  .where(eq(schema.users.id, enrollment.enrolledBy));
                return user?.email;
              },
            );
            if (sender.reason) {
              outcome = "skipped";
              outcomeReason = sender.reason;
            } else {
              const { reason: _, ...selected } = sender;
              const queued = await outbox.composeAutomation(
                {
                  ...selected,
                  idempotencyKey,
                  to: [{ address: email }],
                  subject: (currentStep as CadenceEmailStep).name ?? "Cadence Outreach",
                  summary: "Automated sequence message",
                  attachments: [],
                },
                { module: enrollment.recordModule, id: enrollment.recordId },
                currentStep.templateId,
              );
              if (!queued) {
                outcome = "skipped";
                outcomeReason = "template_unavailable";
              }
            }
          }
        } else if (currentStep.kind === "task") {
          if (recordService) {
            const taskStep = currentStep as CadenceTaskStep;
            const isContactOrLead =
              enrollment.recordModule === "Leads" || enrollment.recordModule === "Contacts";
            const task = await recordService.create(
              "Tasks",
              {
                Subject: taskStep.subject,
                Priority: taskStep.priority,
                Status: "Not Started",
                Due_Date: dueDateAfter(now, taskStep.dueOffsetDays, timeZone),
                Owner: enrollment.enrolledBy,
                ...((taskStep as { description?: string }).description
                  ? { Description: (taskStep as { description?: string }).description }
                  : {}),
                ...(isContactOrLead
                  ? { Who_Id: { module: enrollment.recordModule, id: enrollment.recordId } }
                  : { What_Id: { module: enrollment.recordModule, id: enrollment.recordId } }),
              },
              { idempotencyKey },
            );
            created = { module: "Tasks", id: task.id };
          }
        } else if (currentStep.kind === "call") {
          if (recordService) {
            const callStep = currentStep as CadenceCallStep;
            const isContactOrLead =
              enrollment.recordModule === "Leads" || enrollment.recordModule === "Contacts";
            const call = await recordService.create(
              "Calls",
              {
                Subject: callStep.subject,
                Call_Type: callStep.callType,
                ...callToMake(callStep.callType),
                Call_Start_Time: now.toISOString(),
                Owner: enrollment.enrolledBy,
                ...((callStep as { description?: string }).description
                  ? { Description: (callStep as { description?: string }).description }
                  : {}),
                ...(isContactOrLead
                  ? { Who_Id: { module: enrollment.recordModule, id: enrollment.recordId } }
                  : { What_Id: { module: enrollment.recordModule, id: enrollment.recordId } }),
              },
              { idempotencyKey },
            );
            created = { module: "Calls", id: call.id };
          }
        }
      } catch (err) {
        if (
          isAppError(err) &&
          (err.code === "default_sender_unavailable" || err.code === "record_locked")
        ) {
          outcome = "skipped";
          outcomeReason = err.code;
        } else if (mailSendingRefusal(err)) {
          outcome = "skipped";
          outcomeReason = mailSendingRefusal(err) ?? null;
        } else if (
          err instanceof ForbiddenError ||
          (err as { name?: string }).name === "ForbiddenError"
        ) {
          outcome = "skipped";
          outcomeReason = "actor_lost_access";
        } else if (isRestricted(err)) {
          outcome = "skipped";
          outcomeReason = isOptedOut(err) ? "opted_out" : "processing_stopped";
        } else {
          throw err;
        }
      }
    }

    // 8. Record step run in cadence_step_runs
    await tx.insert(schema.cadenceStepRuns).values({
      organizationId: ctx.orgId,
      enrollmentId: enrollment.id,
      stepId: currentStep.id,
      generation: enrollment.generation,
      outcome,
      outcomeReason,
      createdModule: created?.module ?? null,
      createdRecordId: created?.id ?? null,
      executedAt: now,
    });

    // 9. Advance enrollment: find next step or complete
    const nextStep = steps[currentStepIndex + 1];
    if (nextStep) {
      const nextDueAt = computeDueAt(now, nextStep.delay, timeZone);
      await tx
        .update(schema.cadenceEnrollments)
        .set({
          nextStepId: nextStep.id,
          nextDueAt,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
            eq(schema.cadenceEnrollments.id, enrollment.id),
          ),
        );
      await scheduleCadenceStep(params.deps?.jobQueue, {
        ...enrollment,
        nextStepId: nextStep.id,
        nextDueAt,
      });
    } else {
      await tx
        .update(schema.cadenceEnrollments)
        .set({
          state: "completed",
          nextStepId: null,
          nextDueAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
            eq(schema.cadenceEnrollments.id, enrollment.id),
          ),
        );
      await params.deps?.signal?.(ctx.orgId, "cadence_finished", enrollment);
    }

    if (outcome === "skipped") {
      return {
        status: "skipped",
        stepId: currentStep.id,
        outcome: "skipped",
        reason: outcomeReason ?? "unknown",
      };
    }

    return {
      status: "completed",
      stepId: currentStep.id,
      outcome: "completed",
    };
  });
}

export interface SweepDueEnrollmentsOptions {
  limit?: number;
  asOf?: Date;
  deps?: CadenceWorkerDeps;
  jobFence?: JobFence;
  jobQueue?: JobQueue;
}

/**
 * Finds active due enrollments for an organisation and runs or enqueues them.
 * Due batch capped at 200 per worker tick (ADR 0019 §consequences).
 */
export async function sweepDueEnrollments(
  ctx: OrgContext,
  options?: SweepDueEnrollmentsOptions,
): Promise<number> {
  const asOf = options?.asOf ?? options?.deps?.now?.() ?? new Date();
  const limit = Math.min(options?.limit ?? 200, 200);

  const dueRows = await withOrg(ctx, async (tx) => {
    return tx
      .select({
        id: schema.cadenceEnrollments.id,
        organizationId: schema.cadenceEnrollments.organizationId,
        state: schema.cadenceEnrollments.state,
        nextStepId: schema.cadenceEnrollments.nextStepId,
        nextDueAt: schema.cadenceEnrollments.nextDueAt,
        generation: schema.cadenceEnrollments.generation,
      })
      .from(schema.cadenceEnrollments)
      .innerJoin(
        schema.cadences,
        and(
          eq(schema.cadences.organizationId, schema.cadenceEnrollments.organizationId),
          eq(schema.cadences.id, schema.cadenceEnrollments.cadenceId),
        ),
      )
      .where(
        and(
          eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
          eq(schema.cadenceEnrollments.state, "active"),
          eq(schema.cadences.status, "active"),
          sql`${schema.cadenceEnrollments.nextStepId} IS NOT NULL`,
          lte(schema.cadenceEnrollments.nextDueAt, asOf),
        ),
      )
      .orderBy(schema.cadenceEnrollments.nextDueAt)
      .limit(limit);
  });

  const queue = options?.jobQueue ?? options?.deps?.jobQueue;
  if (queue) {
    let enqueuedCount = 0;
    for (const row of dueRows) {
      await scheduleCadenceStep(queue, row);
      enqueuedCount++;
    }
    return enqueuedCount;
  }

  let executedCount = 0;
  for (const row of dueRows) {
    if (!row.nextStepId) continue;
    const result = await executeCadenceStep(ctx, {
      enrollmentId: row.id,
      stepId: row.nextStepId,
      generation: row.generation,
      jobFence: options?.jobFence,
      deps: options?.deps,
    });
    if (
      result.status === "completed" ||
      result.status === "skipped" ||
      result.status === "exited"
    ) {
      executedCount++;
    }
  }

  return executedCount;
}

/**
 * Sweeps custom view audiences: resolves viewId within org and enrolls matching records.
 * CTO item 3: viewId resolved and verified inside org at execution time.
 * Finding 4: enrollNewMatches enrolls new matches only; does not infinitely re-enroll completed records.
 */
export async function sweepAudienceCustomViews(
  ctx: OrgContext,
  deps: CadenceWorkerDeps & { recordService: RecordService },
): Promise<{ enrolledCount: number }> {
  let enrolledCount = 0;
  const now = deps.now?.() ?? (await databaseNow());
  const timeZone = deps.timeZone ?? (await getOrganizationTimeZone(ctx.orgId));

  const activeViewCadences = await withOrg(ctx, async (tx) => {
    return tx
      .select({
        cadenceId: schema.cadences.id,
        module: schema.cadences.module,
        versionId: schema.cadences.publishedVersionId,
        publishedBy: schema.cadenceVersions.publishedBy,
        audience: schema.cadenceVersions.audience,
        steps: schema.cadenceVersions.steps,
      })
      .from(schema.cadences)
      .innerJoin(
        schema.cadenceVersions,
        and(
          eq(schema.cadenceVersions.organizationId, schema.cadences.organizationId),
          eq(schema.cadenceVersions.id, schema.cadences.publishedVersionId),
        ),
      )
      .where(
        and(eq(schema.cadences.organizationId, ctx.orgId), eq(schema.cadences.status, "active")),
      );
  });

  for (const cad of activeViewCadences) {
    if (!cad.versionId) continue;
    const audience = cad.audience as { kind: string; viewId?: string; enrollNewMatches?: boolean };
    if (audience?.kind !== "custom_view" || !audience.viewId) continue;

    // Query matching records from custom view
    const matchingRecords: RecordData[] = [];
    try {
      for (let page = 1; ; page++) {
        const listed = await deps.recordService.list(cad.module, {
          viewId: audience.viewId,
          page,
          perPage: 100,
        });
        matchingRecords.push(...listed.records);
        if (!listed.moreRecords) break;
      }
    } catch (error) {
      // A view that is gone, or whose conditions no longer fit, holds up no other cadence.
      if (isAppError(error)) continue;
      throw error;
    }

    const steps = (cad.steps as CadenceStep[]) ?? [];
    const firstStep = steps[0];

    for (const rec of matchingRecords) {
      // Query all existing enrollments for this cadence and record
      const existingEnrollments = await withOrg(ctx, async (tx) => {
        return tx
          .select({
            id: schema.cadenceEnrollments.id,
            state: schema.cadenceEnrollments.state,
            updatedAt: schema.cadenceEnrollments.updatedAt,
          })
          .from(schema.cadenceEnrollments)
          .where(
            and(
              eq(schema.cadenceEnrollments.organizationId, ctx.orgId),
              eq(schema.cadenceEnrollments.cadenceId, cad.cadenceId),
              eq(schema.cadenceEnrollments.recordModule, cad.module),
              eq(schema.cadenceEnrollments.recordId, rec.id),
            ),
          )
          .orderBy(sql`${schema.cadenceEnrollments.updatedAt} desc`);
      });

      // 1. If active or paused enrollment exists -> skip (cannot have duplicate non-final enrollments)
      const hasActive = existingEnrollments.some(
        (e) => e.state === "active" || e.state === "paused",
      );
      if (hasActive) {
        continue;
      }

      // 2. If enrollNewMatches is false:
      // If any enrollment already exists for this record -> do not enroll
      if (!audience.enrollNewMatches && existingEnrollments.length > 0) {
        continue;
      }

      // 3. If previous enrollment completed/exited:
      // Only re-enroll if the record newly matched the view (modified after the previous enrollment completed/exited)
      if (existingEnrollments.length > 0) {
        const lastEnrollment = existingEnrollments[0];
        if (!lastEnrollment) continue;
        const recordModified = rec.fields.Modified_Time
          ? new Date(rec.fields.Modified_Time as string)
          : rec.fields.Created_Time
            ? new Date(rec.fields.Created_Time as string)
            : null;

        // If the record was not modified after previous enrollment completed/exited, it's not a new match!
        if (!recordModified || recordModified.getTime() <= lastEnrollment.updatedAt.getTime()) {
          continue;
        }
      }

      const nextDueAt = firstStep ? computeDueAt(now, firstStep.delay, timeZone) : null;

      const enrolledBy = ctx.userId || (rec.fields.Owner as string) || cad.publishedBy;
      if (!enrolledBy) continue;
      const enrolled = await withOrg(ctx, async (tx) => {
        const [enrollment] = await tx
          .insert(schema.cadenceEnrollments)
          .values({
            organizationId: ctx.orgId,
            cadenceId: cad.cadenceId,
            versionId: cad.versionId as string,
            recordModule: cad.module,
            recordId: rec.id,
            enrolledBy,
            state: firstStep ? "active" : "completed",
            generation: 1,
            nextStepId: firstStep?.id ?? null,
            nextDueAt,
          })
          // The one-active index: another worker enrolled the record in the meantime.
          .onConflictDoNothing()
          .returning();
        if (enrollment) await scheduleCadenceStep(deps.jobQueue, enrollment);
        return enrollment;
      });
      if (!enrolled) continue;

      enrolledCount++;
    }
  }

  return { enrolledCount };
}

// ============================================================================
// Job Catalog and Handlers (ADR 0019 §6, ADR 0013 §3)
// ============================================================================

export const CADENCE_STEP_JOB_KIND = "cadence_step";
export const CADENCE_STEP_JOB_VERSION = 1;

export const cadenceStepJobDefinition: JobDefinition = {
  kind: CADENCE_STEP_JOB_KIND,
  version: CADENCE_STEP_JOB_VERSION,
  referenceKeys: ["enrollmentId", "stepId", "cadenceGeneration"],
  // The step run row and the record's idempotency key make a replay produce no second effect.
  retrySafe: true,
};

export const CADENCE_SWEEP_JOB_KIND = "cadence_sweep";
export const CADENCE_SWEEP_JOB_VERSION = 1;

export const cadenceSweepJobDefinition: JobDefinition = {
  kind: CADENCE_SWEEP_JOB_KIND,
  version: CADENCE_SWEEP_JOB_VERSION,
  referenceKeys: [],
  retrySafe: true,
};

export const cadenceJobDefinitions: readonly JobDefinition[] = [
  cadenceStepJobDefinition,
  cadenceSweepJobDefinition,
] as const;

export function createCadenceJobCatalog(): JobCatalog {
  return new JobCatalog(cadenceJobDefinitions);
}

export interface CadenceHandlerContext {
  readonly organizationId: string;
  readonly job: Job;
  readonly fence: JobFence;
  readonly signal?: AbortSignal;
  checkpoint(): Promise<void>;
}

export function createCadenceStepHandler(deps: CadenceWorkerDeps) {
  if (!deps?.accessSnapshotProvider) {
    throw new Error("createCadenceStepHandler requires accessSnapshotProvider");
  }
  return {
    kind: CADENCE_STEP_JOB_KIND,
    version: CADENCE_STEP_JOB_VERSION,
    async isCurrent(c: CadenceHandlerContext): Promise<boolean> {
      const { enrollmentId, stepId, cadenceGeneration } = c.job.payload;
      const gen = Number(cadenceGeneration);
      if (!enrollmentId || !stepId || Number.isNaN(gen)) return false;
      return withOrg(systemOrgContext(c.organizationId), async (tx) => {
        const [enrollment] = await tx
          .select({
            state: schema.cadenceEnrollments.state,
            generation: schema.cadenceEnrollments.generation,
            nextStepId: schema.cadenceEnrollments.nextStepId,
            cadenceId: schema.cadenceEnrollments.cadenceId,
          })
          .from(schema.cadenceEnrollments)
          .where(
            and(
              eq(schema.cadenceEnrollments.organizationId, c.organizationId),
              eq(schema.cadenceEnrollments.id, enrollmentId),
            ),
          );
        if (enrollment?.state !== "active") return false;
        if (enrollment.generation !== gen || enrollment.nextStepId !== stepId) return false;
        const [cadence] = await tx
          .select({ status: schema.cadences.status })
          .from(schema.cadences)
          .where(
            and(
              eq(schema.cadences.organizationId, c.organizationId),
              eq(schema.cadences.id, enrollment.cadenceId),
            ),
          );
        return cadence?.status === "active";
      });
    },
    /** A step that failed for good is shown on the enrollment, which stops. */
    async onFailed(job: Job): Promise<void> {
      const { enrollmentId, stepId, cadenceGeneration } = job.payload;
      if (!enrollmentId || !stepId) return;
      const now = deps.now?.() ?? new Date();
      await withOrg(systemOrgContext(job.organizationId), async (tx) => {
        const [stopped] = await tx
          .update(schema.cadenceEnrollments)
          .set({
            state: "stopped",
            reason: "step_failed",
            generation: sql`${schema.cadenceEnrollments.generation} + 1`,
            nextStepId: null,
            nextDueAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.cadenceEnrollments.organizationId, job.organizationId),
              eq(schema.cadenceEnrollments.id, enrollmentId),
              eq(schema.cadenceEnrollments.state, "active"),
              eq(schema.cadenceEnrollments.nextStepId, stepId),
              eq(schema.cadenceEnrollments.generation, Number(cadenceGeneration)),
            ),
          )
          .returning({ id: schema.cadenceEnrollments.id });
        if (!stopped) return;
        await tx.insert(schema.cadenceStepRuns).values({
          organizationId: job.organizationId,
          enrollmentId,
          stepId,
          generation: Number(cadenceGeneration),
          outcome: "failed",
          outcomeReason: job.lastErrorCode ?? "internal",
          executedAt: now,
        });
      });
    },
    async run(c: CadenceHandlerContext): Promise<void> {
      const { enrollmentId, stepId, cadenceGeneration } = c.job.payload;
      const generation = Number(cadenceGeneration);
      if (!enrollmentId || !stepId || Number.isNaN(generation)) {
        throw new JobExecutionError({ code: "invalid_payload", retryable: false });
      }
      await c.checkpoint();
      try {
        const result = await executeCadenceStep(await organizationSystemContext(c.organizationId), {
          enrollmentId,
          stepId,
          generation,
          jobFence: c.fence,
          deps,
        });
        if (result.status === "aborted") {
          if (result.reason === "fence_lease_lost") {
            throw new JobExecutionError({ code: "lease_expired", retryable: true });
          }
        }
      } catch (err) {
        if (err instanceof JobExecutionError) throw err;
        throw new JobExecutionError({ code: "transient", retryable: true }, err);
      }
    },
  };
}

export function createCadenceSweepHandler(
  deps: CadenceWorkerDeps & { recordService: RecordService },
) {
  return {
    kind: CADENCE_SWEEP_JOB_KIND,
    version: CADENCE_SWEEP_JOB_VERSION,
    async isCurrent(): Promise<boolean> {
      return true;
    },
    async run(c: CadenceHandlerContext): Promise<void> {
      await c.checkpoint();
      const ctx = await organizationSystemContext(c.organizationId);
      await sweepAudienceCustomViews(ctx, deps);
      await sweepDueEnrollments(ctx, { deps, jobFence: c.fence });
    },
  };
}
