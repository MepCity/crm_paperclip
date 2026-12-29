import { sql } from "drizzle-orm";
import { mayHearOf } from "../access/team-people";
import { defaultLanguage, type InterfaceLanguage } from "../default-language";
import { JobCatalog, PostgresJobQueue } from "../jobs";
import { createMailOutbox, mailSendJobDefinition } from "../mail/outbox";
import { type MailSendingRefusal, mailSendingRefusal } from "../mail/recipient-policy";
import { guardRecipients } from "../mail/sending";
import { createPostgresMailRepository } from "../mail/storage";
import { getNotificationService } from "../notifications";
import { isRestricted } from "../records/restrictions";
import { isSandbox, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";

const repository = createPostgresMailRepository();
const outbox: Parameters<typeof createMailOutbox>[1] = {
  repository,
  queue: new PostgresJobQueue(new JobCatalog([mailSendJobDefinition])),
  recipientGuard: (...asked) => guardRecipients(repository, ...asked),
};

export type TaskNoticeSubject = (
  language: InterfaceLanguage,
  kind: "assigned" | "reminder",
) => string;

export async function queueTaskNotice(
  ctx: OrgContext,
  owner: string,
  recordId: string,
  kind: "assigned" | "reminder",
  subjectFor: TaskNoticeSubject,
  /** When it came due or was asked for; null when nobody knows. */
  requestedAt: string | null,
): Promise<"queued" | "queued_without_sender" | "not_sent" | MailSendingRefusal> {
  if (ctx.sandboxOf || (await isSandbox(ctx.orgId))) return "not_sent";
  return withOrg(ctx, async (tx) => {
    if (!(await mayHearOf(tx, ctx.orgId, "Tasks", [owner])).length) return "not_sent";
    const { rows } = await tx.execute<{
      email: string;
      ui_language: "en" | "tr" | null;
      slug: string;
    }>(
      sql`SELECT u.email, u.ui_language, o.slug FROM memberships m
        JOIN users u ON u.id = m.user_id
        JOIN organizations o ON o.id = m.organization_id
        WHERE m.organization_id = ${ctx.orgId} AND m.user_id::text = ${owner}`,
    );
    const member = rows[0];
    if (!member) return "not_sent";
    const subject = subjectFor(member.ui_language ?? defaultLanguage(), kind);
    const path = `/crm/${encodeURIComponent(member.slug)}/tab/Tasks/${encodeURIComponent(recordId)}`;
    const link = process.env.APP_URL ? new URL(path, process.env.APP_URL).href : path;
    try {
      return await createMailOutbox(ctx, { ...outbox, requestedAt }).queueSystemNotice(
        member.email,
        subject,
        `${subject}\n\n${link}`,
      );
    } catch (error) {
      if (isRestricted(error)) return "not_sent";
      const refusal = mailSendingRefusal(error);
      if (refusal) return refusal;
      throw error;
    }
  });
}

export async function notifyTaskAssignee(
  tx: Transaction,
  ctx: OrgContext,
  actorUserId: string,
  owner: string,
  recordId: string,
  /** `requestedAt`: when the task was asked for, which may be long before it is made. */
  mail: { subjectFor?: TaskNoticeSubject; requestedAt: string | null },
): Promise<void> {
  if (owner === actorUserId) return;
  const written = await getNotificationService().notify(tx, ctx.orgId, {
    recipients: await mayHearOf(tx, ctx.orgId, "Tasks", [owner]),
    kind: "task_assigned",
    actorUserId,
    subject: { recordModule: "Tasks", recordId },
  });
  const { subjectFor, requestedAt } = mail;
  if (written && subjectFor)
    await queueTaskNotice(ctx, owner, recordId, "assigned", subjectFor, requestedAt);
}
