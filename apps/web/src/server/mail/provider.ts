import type { MailSender, OutboxOptions } from "@crm/core/mail/outbox";
import { assertRecipientAllowed } from "@crm/core/mail/recipient-policy";

/**
 * Where a mail provider will be connected (ADR 0009). None is yet: whatever reaches this sender is
 * refused, so nothing leaves the application and the message is shown as not sent.
 */
const sender: MailSender = {
  send: async () => ({ status: "rejected", reason: "not_connected", retryable: false }),
};

/** Checked when a message is written and again just before it is sent. */
const recipientGuard: NonNullable<OutboxOptions["recipientGuard"]> = (targets) =>
  assertRecipientAllowed(
    targets,
    process.env.MAIL_TEST_RECIPIENT ? [process.env.MAIL_TEST_RECIPIENT] : [],
  );

export const mailProvider = { sender, recipientGuard };
