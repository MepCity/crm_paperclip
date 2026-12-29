import { z } from "zod";
import { AppError, errorText, isAppError } from "../errors";
import { normalizeMailAddress } from "./service";
import { type MailParticipant, type MailRepository, mailParticipantSchema } from "./types";

/** Whom the organization writes to: nobody, one trial address, or everybody. */
export type MailSending =
  | { mode: "closed" | "open"; testAddress: string | null }
  | { mode: "test"; testAddress: string };
/** Also the stored reason of a message that was held back. */
export type MailSendingRefusal = "mail_sending_closed" | "recipient_not_allowed";

const REFUSALS = {
  mail_sending_closed: errorText(
    "mailSendingClosed",
    "Sending email is switched off. An administrator can switch it on in Settings > Channels > Email > Organization Emails.",
  ),
  recipient_not_allowed: errorText(
    "mailRecipientNotAllowed",
    "Sending email is in its trial stage: only the allowed test address can be written to, not this recipient.",
  ),
};
export const mailSendingError = (refusal: MailSendingRefusal) =>
  new AppError(refusal, REFUSALS[refusal]);

/** Why the message was held back; undefined for every other failure. */
export const mailSendingRefusal = (error: unknown): MailSendingRefusal | undefined =>
  isAppError(error) && Object.hasOwn(REFUSALS, error.code)
    ? (error.code as MailSendingRefusal)
    : undefined;

/** Nothing leaves an organization without a stored choice, or a store that knows of none. */
export async function mailSending(
  repository: Pick<MailRepository, "mailSending">,
  organizationId: string,
): Promise<MailSending> {
  return (await repository.mailSending?.(organizationId)) ?? { mode: "closed", testAddress: null };
}

/**
 * Refuses unless the setting lets every recipient be written to. Give every envelope recipient,
 * including Cc and Bcc. `limit` narrows it further: the only address this server may write to.
 */
export function assertSendingAllowed(
  sending: MailSending,
  recipients: readonly (string | MailParticipant)[],
  limit?: string | null,
): void {
  if (sending.mode !== "test" && sending.mode !== "open")
    throw mailSendingError("mail_sending_closed");
  if (sending.mode === "test") assertRecipientAllowed(recipients, [sending.testAddress]);
  if (typeof limit === "string") assertRecipientAllowed(recipients, [limit]);
}

/** Refuses unless the list holds one address and every recipient is that address. */
export function assertRecipientAllowed(
  recipients: readonly (string | MailParticipant)[],
  allowList: readonly string[],
): void {
  const address = z.string().trim().email();
  const allowed = z.array(address).length(1).safeParse(allowList);
  const targets = z
    .array(z.union([address, mailParticipantSchema]))
    .min(1)
    .safeParse(recipients);
  if (allowed.success && targets.success) {
    const permitted = allowed.data[0];
    if (
      permitted !== undefined &&
      targets.data.every(
        (recipient) =>
          normalizeMailAddress(typeof recipient === "string" ? recipient : recipient.address) ===
          normalizeMailAddress(permitted),
      )
    )
      return;
  }
  // Never echo addresses, provider errors or configuration into a public error.
  throw mailSendingError("recipient_not_allowed");
}
