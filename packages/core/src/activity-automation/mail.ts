import { schema } from "@crm/db";
import { and, eq, inArray } from "drizzle-orm";
import { outgoingFields } from "../compliance/limits";
import { connectedMailbox, createMailOutbox, type OutboxOptions } from "../mail/outbox";
import { mailSendingRefusal } from "../mail/recipient-policy";
import { mailParticipantSchema } from "../mail/types";
import { withOrg } from "../tenancy";
import { type ActivityAutomationDeps, TITLE_FIELDS } from "./reminders";
import { queueTaskNotice, type TaskNoticeSubject } from "./task-notices";

/** Task reminders are internal notices for the current owner. */
export function taskReminderMail(
  subjectFor: TaskNoticeSubject,
): NonNullable<ActivityAutomationDeps["sendMail"]> {
  return async (ctx, { module, record, to, requestedAt }) => {
    const owner = to[0]?.userId;
    return module === "Tasks" && owner
      ? queueTaskNotice(ctx, owner, record.id, "reminder", subjectFor, requestedAt)
      : "not_sent";
  };
}

/**
 * Reminders by email through the outbox every other message uses, from the mailbox of the
 * activity's owner. `not_sent` when the owner has no connected mailbox or nobody has an address.
 */
export function outboxReminderMail(
  options: OutboxOptions,
): NonNullable<ActivityAutomationDeps["sendMail"]> {
  return async (ctx, { module, record, to, idempotencyKey, requestedAt }) => {
    const owner = record.fields.Owner;
    if (typeof owner !== "string") return "not_sent";
    const mailbox = await connectedMailbox(options.repository, ctx.orgId, owner);
    if (!mailbox) return "not_sent";
    const ids = [owner, ...to.flatMap(({ userId }) => (userId ? [userId] : []))];
    // P22 #6: addresses only of members of this organization, never of a stray user id.
    const users = await withOrg(ctx, (tx) =>
      tx
        .select({ id: schema.users.id, email: schema.users.email })
        .from(schema.users)
        .innerJoin(
          schema.memberships,
          and(
            eq(schema.memberships.userId, schema.users.id),
            eq(schema.memberships.organizationId, ctx.orgId),
          ),
        )
        .where(inArray(schema.users.id, ids)),
    );
    const emailOf = new Map(users.map((user) => [user.id, user.email]));
    const from = mailbox.address ?? emailOf.get(owner);
    const addresses = new Set(
      to.flatMap(({ userId, address }) => (userId && emailOf.get(userId)) || address || []),
    );
    const recipients = [...addresses].flatMap((address) => {
      const parsed = mailParticipantSchema.safeParse({ address });
      return parsed.success ? [parsed.data] : [];
    });
    if (!from || recipients.length === 0) return "not_sent";
    // The mail leaves the application: a title that may not is left out, the reminder still arrives.
    const outgoing = await outgoingFields(ctx, module, record, "external");
    const title = outgoing?.[TITLE_FIELDS[module] ?? ""];
    try {
      const outbox = createMailOutbox(
        { ...ctx, userId: owner },
        { ...options, internalSender: true, requestedAt },
      );
      await outbox.compose({
        idempotencyKey,
        mailboxId: mailbox.id,
        from: { address: from },
        to: recipients,
        subject: typeof title === "string" ? title : "",
        summary: "Activity reminder",
      });
      return "queued";
    } catch (error) {
      const refusal = mailSendingRefusal(error);
      if (refusal) return refusal;
      throw error;
    }
  };
}
