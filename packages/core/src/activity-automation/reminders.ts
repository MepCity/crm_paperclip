import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import { type Job, JobExecutionError, type JobHandler, type JobQueue, jobKey } from "../jobs";
import type { MailSendingRefusal } from "../mail/recipient-policy";
import { NotificationService } from "../notifications";
import type { RecordData, RecordService } from "../records";
import { APPOINTMENTS } from "../records/booking";
import {
  getOrganizationTimeZone,
  organizationSystemContext,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { RELATED_ACTIVITIES } from "./record-activity";
import { ACTIVITY_REMINDER_JOB_KIND } from "./types";
import { type PlannedReminder, planReminders } from "./values";

export interface ReminderMail {
  module: string;
  record: RecordData;
  to: readonly { userId: string | null; address: string | null }[];
  idempotencyKey: string;
  /** When the reminder was due. */
  requestedAt: string;
}

export interface ActivityAutomationDeps {
  jobQueue: JobQueue;
  /** Acts as the system; history names the repeat rule as the author. */
  recordServiceFor: (ctx: OrgContext) => RecordService;
  /** Hands reminder email to the outbox. Without an adapter, the owner gets a pop-up. */
  sendMail?: (
    ctx: OrgContext,
    mail: ReminderMail,
  ) => Promise<"queued" | "queued_without_sender" | "not_sent" | MailSendingRefusal>;
  now?: () => Date;
}

/** Database and record store failures are temporary; the attempt limit ends the retries. */
export async function retried<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof JobExecutionError) throw error;
    throw new JobExecutionError({ code: "transient", retryable: true }, error);
  }
}

export const TITLE_FIELDS: Record<string, string> = {
  Tasks: "Subject",
  Events: "Event_Title",
  Calls: "Subject",
  [APPOINTMENTS]: "Appointment_Name",
};
const START_FIELDS: Record<string, string> = {
  Tasks: "Due_Date",
  Events: "Start_DateTime",
  Calls: "Call_Start_Time",
  [APPOINTMENTS]: "Appointment_Start_Time",
};

const notifications = new NotificationService();

/** Queues the next delivery of every reminder of `record` later than `after`. */
export async function scheduleReminders(
  deps: ActivityAutomationDeps,
  orgId: string,
  module: string,
  record: RecordData,
  after: Date,
  before?: Date,
): Promise<void> {
  const timeZone = await getOrganizationTimeZone(orgId);
  for (const reminder of planReminders(module, record, timeZone, after)) {
    if (before && reminder.dueAt > before) continue;
    const due = String(Math.floor(reminder.dueAt.getTime() / 1000));
    await deps.jobQueue.enqueue(
      { organizationId: orgId },
      {
        kind: ACTIVITY_REMINDER_JOB_KIND,
        payloadVersion: 1,
        payload: {
          moduleRef: module,
          recordId: record.id,
          slotRef: reminder.slot,
          dueRef: due,
        },
        idempotencyKey: jobKey("reminder", record.id, reminder.slot, due),
        runAt: reminder.dueAt.getTime(),
      },
    );
  }
}

function recipients(record: RecordData, reminder: PlannedReminder) {
  if (reminder.audience === "owner") {
    const owner = record.fields.Owner;
    return typeof owner === "string" ? [{ userId: owner, address: null }] : [];
  }
  const participants = record.fields.Participants;
  if (!Array.isArray(participants)) return [];
  return participants.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const { type, id, email } = item as Record<string, unknown>;
    return [
      {
        userId: type === "user" && typeof id === "string" ? id : null,
        address: typeof email === "string" ? email : null,
      },
    ];
  });
}

/** Serializes delivery against removal of the activity and its notices in the record store. */
async function reminderActivityExists(
  tx: Transaction,
  orgId: string,
  module: string,
  recordId: string,
): Promise<boolean> {
  if (!RELATED_ACTIVITIES.has(module)) return true;
  const row = await tx.execute(sql`
    SELECT 1 WHERE
      NOT EXISTS (SELECT FROM record_store_heads WHERE organization_id = ${orgId})
      OR EXISTS (
        SELECT FROM record_store_entries
        WHERE organization_id = ${orgId} AND kind = 'record'
          AND module = ${module} AND entry_key = ${recordId}
        FOR SHARE
      )`);
  return row.rows.length > 0;
}

/** Delivers one reminder. The delivery row and the notifications commit together. */
export async function deliverReminder(
  deps: ActivityAutomationDeps,
  orgId: string,
  payload: Job["payload"],
): Promise<"delivered" | "superseded" | "already_delivered"> {
  const ctx = await organizationSystemContext(orgId);
  const { moduleRef: module, recordId, slotRef: slot, dueRef } = payload;
  if (!module || !recordId || !slot || !dueRef) return "superseded";
  let record: RecordData;
  try {
    record = await deps.recordServiceFor(ctx).get(module, recordId);
  } catch (error) {
    if (error instanceof NotFoundError) return "superseded";
    throw error;
  }
  const timeZone = await getOrganizationTimeZone(orgId);
  const due = Number(dueRef) * 1000;
  // The record decides: a moved, removed or completed activity no longer has this delivery.
  const reminder = planReminders(module, record, timeZone, new Date(due - 1)).find(
    (item) => item.slot === slot && Math.floor(item.dueAt.getTime() / 1000) === Number(dueRef),
  );
  if (!reminder) return "superseded";
  return withOrg(ctx, async (tx) => {
    if (!(await reminderActivityExists(tx, orgId, module, recordId))) return "superseded";
    const to = recipients(record, reminder);
    // Outside participants have no pop-up, so theirs is always an email.
    const byMail = to.filter(({ userId }) => reminder.action !== "POPUP" || userId === null);
    const [delivery] = await tx
      .insert(schema.activityReminders)
      .values({
        organizationId: orgId,
        recordModule: module,
        recordId,
        slot,
        dueAt: new Date(due),
        outcome: "delivered",
        executedAt: deps.now?.() ?? new Date(),
      })
      .onConflictDoNothing()
      .returning();
    if (!delivery) return "already_delivered";
    const mail = byMail.length
      ? ((await deps.sendMail?.(ctx, {
          module,
          record,
          to: byMail,
          idempotencyKey: jobKey("reminder", recordId, slot, dueRef),
          requestedAt: new Date(due).toISOString(),
        })) ?? "not_sent")
      : null;
    const isHandedOver = mail === "queued" || mail === "queued_without_sender";
    const emailUnavailable = mail !== null && mail !== "queued";
    const refusal =
      mail === null || mail === "not_sent" || isHandedOver ? null : (mail as MailSendingRefusal);
    if (mail)
      await tx
        .update(schema.activityReminders)
        .set({
          emailOutcome: isHandedOver ? "queued" : "not_sent",
          reason: emailUnavailable ? (refusal ?? "no_mail_account") : null,
        })
        .where(
          and(
            eq(schema.activityReminders.organizationId, orgId),
            eq(schema.activityReminders.id, delivery.id),
          ),
        );
    // While email cannot be sent the pop-up still arrives and says so; nobody misses the reminder.
    const popup = to.filter(() => reminder.action !== "EMAIL" || emailUnavailable);
    const title = record.fields[TITLE_FIELDS[module] ?? ""];
    const starts = record.fields[START_FIELDS[module] ?? ""];
    await notifications.notify(tx, orgId, {
      recipients: popup.flatMap(({ userId }) => (userId ? [userId] : [])),
      kind: "activity_reminder",
      actorUserId: null,
      subject: {
        recordModule: module,
        recordId,
        title: typeof title === "string" ? title : "",
        startsAt:
          typeof starts === "string"
            ? module === "Events" && record.fields.All_day === true
              ? starts.slice(0, 10)
              : starts
            : null,
        ...(emailUnavailable ? { emailNotSent: true } : {}),
        ...(refusal ? { emailReason: refusal } : {}),
      },
    });
    // A repeating reminder continues from now: deliveries missed during downtime are not repeated.
    const now = deps.now?.() ?? new Date();
    await scheduleReminders(deps, orgId, module, record, now.getTime() > due ? now : new Date(due));
    return "delivered";
  });
}

export function createReminderHandler(deps: ActivityAutomationDeps): JobHandler {
  return {
    kind: ACTIVITY_REMINDER_JOB_KIND,
    version: 1,
    isCurrent: async () => true,
    async run(context) {
      await context.checkpoint();
      await retried(() => deliverReminder(deps, context.organizationId, context.job.payload));
    },
    async onFailed(job) {
      const { moduleRef, recordId, slotRef, dueRef } = job.payload;
      if (!moduleRef || !recordId || !slotRef || !dueRef) return;
      await withOrg(systemOrgContext(job.organizationId), async (tx) => {
        if (!(await reminderActivityExists(tx, job.organizationId, moduleRef, recordId))) return;
        await tx
          .insert(schema.activityReminders)
          .values({
            organizationId: job.organizationId,
            recordModule: moduleRef,
            recordId,
            slot: slotRef,
            dueAt: new Date(Number(dueRef) * 1000),
            outcome: "failed",
            reason: job.lastErrorCode ?? "internal",
          })
          .onConflictDoNothing();
      });
    },
  };
}
