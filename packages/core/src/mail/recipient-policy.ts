import { z } from "zod";
import { AppError, type ErrorText, errorText, isAppError } from "../errors";
import { normalizeMailAddress } from "./service";
import { type MailParticipant, type MailRepository, mailParticipantSchema } from "./types";

/** Whom the organization writes to: nobody, one trial address, or everybody. */
export type MailSending =
  | { mode: "closed" | "open"; testAddress: string | null }
  | { mode: "test"; testAddress: string };
/** Also the stored reason of a message that was held back. */
export type MailSendingRefusal =
  | "mail_sending_closed"
  | "recipient_not_allowed"
  /** The permission it was asked for under has ended; there may be another one since. */
  | "mail_sending_changed"
  /** The person it would leave in the name of may not send it, or not any more. */
  | "mail_not_permitted";
/** The right a mail needs; without a module any one will do. */
export interface MailRight {
  kind: "email" | "mass_email" | "none";
  /** API name of the module of the record it is about. */
  module: string | null;
}
/** The setting as one mail finds it. */
export type MailSendingReading = MailSending & {
  /** When the mail was asked for, to be stored with it and given again before it is sent. */
  askedAt: string;
  /** Asked for before the present permission began. */
  isStale: boolean;
  /** When the present permission began, which names it. */
  since: string;
  /** Asked for before `testAddress` could be written to without a break since. */
  isStaleForTest: boolean;
};
/** `at`: when the mail was asked for or came due; now without it, and null when nobody knows. */
export interface MailAsked {
  at?: string | null;
  /** Keeps the setting as it is until the surrounding transaction ends. */
  hold?: boolean;
  /** In whose name it leaves and the right they need for it. */
  writer?: { userId: string; right: MailRight };
}

const REFUSALS: Record<MailSendingRefusal, ErrorText> = {
  mail_sending_closed: errorText(
    "mailSendingClosed",
    "Sending email is switched off. An administrator can switch it on in Settings > Channels > Email > Organization Emails.",
  ),
  recipient_not_allowed: errorText(
    "mailRecipientNotAllowed",
    "Sending email is in its trial stage: only the allowed test address can be written to, not this recipient.",
  ),
  mail_sending_changed: errorText(
    "mailSendingChangedSince",
    "The permission to send email was changed after this message was requested, so it was not sent. Send it again if you still want to.",
  ),
  mail_not_permitted: errorText(
    "mailNotPermittedSince",
    "The profile of its sender does not have the permission to send this email, so it was not sent.",
  ),
};
export const mailSendingError = (refusal: MailSendingRefusal) =>
  new AppError(refusal, REFUSALS[refusal]);

/** Why the message was held back; undefined for every other failure. */
export const mailSendingRefusal = (error: unknown): MailSendingRefusal | undefined =>
  isAppError(error) && Object.hasOwn(REFUSALS, error.code)
    ? (error.code as MailSendingRefusal)
    : undefined;

/** Names the closed state of an organization that never chose: before every permission. */
const NEVER = new Date(0).toISOString();

/**
 * The setting for one mail. Nothing leaves an organization without a stored choice, or a store
 * that knows of none.
 */
export async function mailSending(
  repository: Pick<MailRepository, "mailSending">,
  organizationId: string,
  asked?: MailAsked,
): Promise<MailSendingReading> {
  return (
    (await repository.mailSending?.(organizationId, asked)) ?? {
      mode: "closed",
      testAddress: null,
      askedAt: "",
      since: NEVER,
      isStale: true,
      isStaleForTest: true,
    }
  );
}

/**
 * Refuses unless the setting lets every recipient be written to. Give every envelope recipient,
 * including Cc and Bcc. `limit` narrows it further: the only address this server may write to.
 */
export function assertSendingAllowed(
  sending: MailSending & { isStale?: boolean; isStaleForTest?: boolean },
  recipients: readonly (string | MailParticipant)[],
  limit?: string | null,
): void {
  if (sending.mode !== "test" && sending.mode !== "open")
    throw mailSendingError("mail_sending_closed");
  if (sending.mode === "test") assertRecipientAllowed(recipients, [sending.testAddress]);
  if (typeof limit === "string") assertRecipientAllowed(recipients, [limit]);
  // What was allowed all the time since it was asked for goes on, whichever setting allowed it.
  const { testAddress } = sending;
  const isStale =
    testAddress !== null && areOnly(recipients, testAddress)
      ? (sending.isStale ?? false) && (sending.isStaleForTest ?? true)
      : sending.isStale;
  if (isStale) throw mailSendingError("mail_sending_changed");
}

const areOnly = (recipients: readonly (string | MailParticipant)[], address: string) =>
  recipients.length > 0 &&
  recipients.every(
    (recipient) =>
      normalizeMailAddress(typeof recipient === "string" ? recipient : recipient.address) ===
      normalizeMailAddress(address),
  );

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
    if (permitted !== undefined && areOnly(targets.data, permitted)) return;
  }
  // Never echo addresses, provider errors or configuration into a public error.
  throw mailSendingError("recipient_not_allowed");
}
