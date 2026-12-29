import { gmailTestOrigin } from "./connectors/gmail/transport";
import {
  assertSendingAllowed,
  type MailAsked,
  type MailSending,
  mailSending,
  mailSendingError,
} from "./recipient-policy";
import type { MailParticipant, MailRepository } from "./types";

export { holdsMailRight } from "./right";

type Settings = Pick<MailRepository, "mailSending" | "writerMay">;

/**
 * The one address this server may write to, whatever the setting says; null without such a limit.
 * Outside production real people are never written to, so there it is nobody unless the variable
 * names an address or a fake stands in for Google. An unusable fake lets nobody be written to.
 */
export function mailServerLimit(env = process.env): string | null {
  const fake = gmailTestOrigin(env);
  if (fake === null) return "";
  if (env.MAIL_TEST_RECIPIENT) return env.MAIL_TEST_RECIPIENT;
  return env.NODE_ENV === "production" || fake ? null : "";
}

/** The setting for one mail, read once for any number of recipients. */
export async function readMailSending(
  repository: Settings,
  organizationId: string,
  asked?: MailAsked,
) {
  const sending = await mailSending(repository, organizationId, asked);
  const limit = mailServerLimit();
  const state: MailSending["mode"] =
    sending.mode === "open" && limit !== null ? "test" : sending.mode;
  return {
    state,
    askedAt: sending.askedAt,
    since: sending.since,
    /** Refuses what no recipient could change. */
    assertOpen() {
      if (state === "closed") throw mailSendingError("mail_sending_closed");
      // Unless it goes to the test address only, which is known with the recipients.
      if (sending.isStale && (sending.testAddress === null || sending.isStaleForTest))
        throw mailSendingError("mail_sending_changed");
    },
    assertAllowed: (recipients: readonly MailParticipant[]) =>
      assertSendingAllowed(sending, recipients, limit),
  };
}

/**
 * The check of the outbox and its sender: the setting, the recipients and the right of the writer.
 * Answers when the mail was asked for.
 */
export async function guardRecipients(
  repository: Settings,
  recipients: readonly MailParticipant[],
  organizationId: string,
  asked?: MailAsked,
): Promise<string> {
  const sending = await readMailSending(repository, organizationId, asked);
  sending.assertAllowed(recipients);
  if (asked?.writer && (await repository.writerMay?.(organizationId, asked.writer)) === false)
    throw mailSendingError("mail_not_permitted");
  return sending.askedAt;
}
