import { type OrgContext, withOrg } from "@crm/core";
import { ConflictError, errorText, parseInput } from "@crm/core/errors";
import {
  assertSendingAllowed,
  type MailSending,
  mailSending,
  mailSendingError,
} from "@crm/core/mail/recipient-policy";
import { normalizeMailAddress } from "@crm/core/mail/service";
import { failWaitingMail } from "@crm/core/mail/storage";
import { type MailParticipant, mailboxAddressSchema } from "@crm/core/mail/types";
import { stopMassMails } from "@crm/core/mass-mail";
import { sql } from "@crm/db";
import { z } from "zod";
import { noteSettings } from "@/server/audit-log/record";
import { mailStates } from "./state";

/**
 * The one address this server may write to, whatever the setting says; null without such a limit.
 * Outside production real people are never written to, so there it is nobody unless the variable
 * names an address or a fake stands in for Google.
 */
function serverLimit(): string | null {
  if (process.env.MAIL_TEST_RECIPIENT) return process.env.MAIL_TEST_RECIPIENT;
  return process.env.NODE_ENV === "production" || process.env.GMAIL_TEST_ORIGIN ? null : "";
}

/** What people are told before they write; the check itself is `recipientGuard`. */
export type MailSendingState = MailSending["mode"];

/** The setting as it is now, read once for any number of recipients. */
export async function mailSendingNow(orgId: string) {
  const { repository } = await mailStates.open({ orgId });
  const sending = await mailSending(repository, orgId);
  const limit = serverLimit();
  const state: MailSendingState = sending.mode === "open" && limit !== null ? "test" : sending.mode;
  return {
    state,
    assertAllowed: (recipients: readonly MailParticipant[]) =>
      assertSendingAllowed(sending, recipients, limit),
  };
}

export async function assertMailSendingOpen(orgId: string): Promise<void> {
  if ((await mailSendingNow(orgId)).state === "closed")
    throw mailSendingError("mail_sending_closed");
}

/** Checked when a message is written and again just before it is sent. */
export async function recipientGuard(
  recipients: readonly MailParticipant[],
  organizationId: string,
): Promise<void> {
  (await mailSendingNow(organizationId)).assertAllowed(recipients);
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
    serverLimited: serverLimit() !== null,
  };
}

/** The settings route checks emailSettings before calling this. */
export async function changeMailSending(ctx: OrgContext, input: unknown) {
  const next = parseInput(mailSendingInput, input);
  const saved = await withOrg(ctx, async (tx) => {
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
    if (before.mode === next.mode && before.testAddress === testAddress) return false;
    await tx.execute(sql`
      INSERT INTO mail_sender_settings (organization_id, sending, test_address, sending_revision)
      VALUES (${ctx.orgId}, ${next.mode}, ${testAddress}, ${before.revision + 1})
      ON CONFLICT (organization_id) DO UPDATE SET sending = excluded.sending,
        test_address = excluded.test_address, sending_revision = excluded.sending_revision`);
    // Nothing old may leave later: neither what waits now, nor what was left from a closed time.
    if (before.mode === "closed" || next.mode === "closed") {
      await failWaitingMail(tx, ctx.orgId);
      await stopMassMails(tx, ctx.orgId, "mail_sending_closed");
    } else if (next.mode === "test") {
      await failWaitingMail(tx, ctx.orgId, normalizeMailAddress(next.testAddress));
    }
    return true;
  });
  if (saved)
    await noteSettings(ctx, {
      area: "mail_sending",
      action: { open: "activated", test: "updated", closed: "deactivated" }[next.mode] as
        | "activated"
        | "updated"
        | "deactivated",
      ...(next.mode === "test" ? { targetName: next.testAddress } : {}),
    });
  return { result: "sending_saved" as const, sending: await mailSendingSettings(ctx) };
}
