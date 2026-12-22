import { schema } from "@crm/db";
import { and, eq, inArray } from "drizzle-orm";
import { createMailOutbox, type OutboxOptions } from "../mail/outbox";
import { withOrg } from "../tenancy";
import { type ActivityAutomationDeps, TITLE_FIELDS } from "./reminders";

/**
 * Reminders by email through the outbox every other message uses, from the mailbox of the
 * activity's owner. `not_sent` when the owner has no connected mailbox or nobody has an address.
 */
export function outboxReminderMail(
  options: OutboxOptions,
): NonNullable<ActivityAutomationDeps["sendMail"]> {
  return async (ctx, { module, record, to, idempotencyKey }) => {
    const owner = record.fields.Owner;
    if (typeof owner !== "string") return "not_sent";
    const { mailboxes } = await options.repository.read(ctx.orgId);
    const mailbox = mailboxes.find(
      (box) =>
        box.organizationId === ctx.orgId && box.ownerUserId === owner && box.status === "connected",
    );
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
    const from = emailOf.get(owner);
    const addresses = new Set(
      to.flatMap(({ userId, address }) => (userId && emailOf.get(userId)) || address || []),
    );
    if (!from || addresses.size === 0) return "not_sent";
    const title = record.fields[TITLE_FIELDS[module] ?? ""];
    await createMailOutbox({ ...ctx, userId: owner }, options).compose({
      idempotencyKey,
      mailboxId: mailbox.id,
      from: { address: from },
      to: [...addresses].map((address) => ({ address })),
      subject: typeof title === "string" ? title : "",
      summary: "Activity reminder",
    });
    return "queued";
  };
}
