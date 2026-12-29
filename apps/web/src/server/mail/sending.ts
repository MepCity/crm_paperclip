import { type OrgContext, withOrg } from "@crm/core";
import { recordSettingChanges } from "@crm/core/audit-log";
import { ConflictError, errorText, parseInput } from "@crm/core/errors";
import type { MailAsked, MailSending } from "@crm/core/mail/recipient-policy";
import { guardRecipients, mailServerLimit, readMailSending } from "@crm/core/mail/sending";
import { settleWaitingMail } from "@crm/core/mail/storage";
import { type MailParticipant, mailboxAddressSchema } from "@crm/core/mail/types";
import { stopMassMails } from "@crm/core/mass-mail";
import { sql } from "@crm/db";
import { z } from "zod";
import { mailStates } from "./state";

/** What people are told before they write; the check itself is `recipientGuard`. */
export type MailSendingState = MailSending["mode"];

/** The setting for mail that is asked for now, or was at another time. */
export async function mailSendingNow(orgId: string, asked?: MailAsked) {
  const { repository } = await mailStates.open({ orgId });
  return readMailSending(repository, orgId, asked);
}

/** Answers when it was asked, for the work that follows. */
export async function assertMailSendingOpen(orgId: string): Promise<string> {
  const sending = await mailSendingNow(orgId);
  sending.assertOpen();
  return sending.askedAt;
}

/** The check of everything that writes or sends mail; see `OutboxOptions.recipientGuard`. */
export async function recipientGuard(
  recipients: readonly MailParticipant[],
  organizationId: string,
  asked?: MailAsked,
): Promise<string> {
  const { repository } = await mailStates.open({ orgId: organizationId });
  return guardRecipients(repository, recipients, organizationId, asked);
}

const revision = z.number().int().nonnegative();
export const mailSendingInput = z.discriminatedUnion("mode", [
  z.strictObject({ action: z.literal("sending"), mode: z.enum(["closed", "open"]), revision }),
  z.strictObject({
    action: z.literal("sending"),
    mode: z.literal("test"),
    testAddress: mailboxAddressSchema,
    revision,
  }),
]);

export async function mailSendingSettings(ctx: OrgContext) {
  const {
    rows: [row],
  } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT sending, test_address, sending_revision FROM mail_sender_settings
      WHERE organization_id = ${ctx.orgId}`),
  );
  return {
    mode: (row?.sending ?? "closed") as MailSending["mode"],
    testAddress: row?.test_address ? String(row.test_address) : null,
    revision: Number(row?.sending_revision ?? 0),
    /** The server lets even less through than the setting. */
    serverLimited: mailServerLimit() !== null,
  };
}

/** The settings route checks emailSettings before calling this. */
export async function changeMailSending(ctx: OrgContext, input: unknown) {
  const next = parseInput(mailSendingInput, input);
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.orgId} FOR NO KEY UPDATE`);
    const before = await mailSendingSettings(ctx);
    if (before.revision !== next.revision)
      throw new ConflictError(
        errorText(
          "mailSendingChanged",
          "Somebody else changed this setting meanwhile. Check it and try again.",
        ),
      );
    // The address stays for the next trial.
    const testAddress = next.mode === "test" ? next.testAddress : before.testAddress;
    if (before.mode === next.mode && before.testAddress === testAddress) return;
    // Waits for the mail that is being stored under the old permission, and for its workers.
    const {
      rows: [old],
    } = await tx.execute(sql`SELECT sending_since::text AS since FROM mail_sender_settings
      WHERE organization_id = ${ctx.orgId} FOR UPDATE`);
    // A new permission begins: what was asked for before it does not leave under it.
    await tx.execute(sql`
      INSERT INTO mail_sender_settings
        (organization_id, sending, test_address, sending_revision, sending_since)
      VALUES (${ctx.orgId}, ${next.mode}, ${testAddress}, ${before.revision + 1}, clock_timestamp())
      ON CONFLICT (organization_id) DO UPDATE SET sending = excluded.sending,
        test_address = excluded.test_address, sending_revision = excluded.sending_revision,
        sending_since = greatest(clock_timestamp(),
          mail_sender_settings.sending_since + interval '1 microsecond')`);
    await settleWaitingMail(
      tx,
      ctx.orgId,
      { mode: before.mode, since: old ? String(old.since) : null },
      next.mode === "test"
        ? { mode: "test", testAddress: next.testAddress }
        : { mode: next.mode, testAddress },
    );
    await stopMassMails(
      tx,
      ctx.orgId,
      next.mode === "closed" ? "mail_sending_closed" : "mail_sending_changed",
    );
    // Part of the change: without its entry in the log there is no change.
    await recordSettingChanges(ctx, [
      {
        area: "mail_sending",
        action: ({ open: "activated", test: "updated", closed: "deactivated" } as const)[next.mode],
        ...(next.mode === "test" ? { targetName: next.testAddress } : {}),
      },
    ]);
  });
  return { result: "sending_saved" as const, sending: await mailSendingSettings(ctx) };
}
