import { gmailTestOrigin } from "./connectors/gmail/transport";
import {
  assertSendingAllowed,
  type MailAsked,
  type MailSending,
  mailSending,
  mailSendingError,
} from "./recipient-policy";
import type { MailParticipant, MailRepository } from "./types";

type Settings = Pick<MailRepository, "mailSending">;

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
    /** Refuses what no recipient could change. */
    assertOpen() {
      if (state === "closed") throw mailSendingError("mail_sending_closed");
      if (sending.isStale) throw mailSendingError("mail_sending_changed");
    },
    assertAllowed: (recipients: readonly MailParticipant[]) =>
      assertSendingAllowed(sending, recipients, limit),
  };
}

/** The check of the outbox and its sender; answers when the mail was asked for. */
export async function guardRecipients(
  repository: Settings,
  recipients: readonly MailParticipant[],
  organizationId: string,
  asked?: MailAsked,
): Promise<string> {
  const sending = await readMailSending(repository, organizationId, asked);
  sending.assertAllowed(recipients);
  return sending.askedAt;
}
