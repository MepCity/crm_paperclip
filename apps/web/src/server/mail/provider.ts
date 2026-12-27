import { createGmailConnector, createGmailMailSender } from "@crm/core/mail/gmail";
import type { MailSender, OutboxOptions } from "@crm/core/mail/outbox";
import { assertRecipientAllowed } from "@crm/core/mail/recipient-policy";
import {
  createPostgresCredentialStore,
  loadPostgresSendContent,
  mailboxLoginAddress,
  markGoogleAccessExpired,
} from "@crm/core/mail/storage";
import { blobs } from "@/server/documents/service";
import { googleMailConfig } from "./google-connection";
import { mailStates } from "./state";

/** Checked when a message is written and again just before it is sent. */
const recipientGuard: NonNullable<OutboxOptions["recipientGuard"]> = (targets) =>
  assertRecipientAllowed(
    targets,
    process.env.MAIL_TEST_RECIPIENT ? [process.env.MAIL_TEST_RECIPIENT] : [],
  );

const sender: Required<MailSender> = {
  async prepare(request, signal) {
    const options = googleMailConfig();
    if (!options) return { status: "rejected", reason: "not_connected", retryable: false };
    const { organizationId, mailboxId } = request;
    const { repository } = await mailStates.open({ orgId: organizationId });
    const find = () => repository.findMailbox(organizationId, mailboxId);
    const mailbox = await find();
    if (mailbox?.status !== "connected" || !mailbox.credentialRef)
      return { status: "rejected", reason: "mailbox_disconnected", retryable: false };
    const credentialRef = mailbox.credentialRef;
    const address =
      mailbox.address ??
      (await mailboxLoginAddress({
        orgId: organizationId,
        userId: mailbox.ownerUserId,
      }));
    if (!address) return { status: "rejected", reason: "mailbox_unavailable", retryable: false };
    const gmail = createGmailMailSender({
      connector: createGmailConnector({
        ...options,
        credentials: createPostgresCredentialStore(organizationId),
      }),
      resolveMailbox: async () => ({ organizationId, id: mailboxId, credentialRef, address }),
      loadContent: (input) => loadPostgresSendContent(input, blobs),
      recipientGuard,
    });
    const recordAuthFailure = async <T extends Awaited<ReturnType<MailSender["send"]>>>(
      result: T,
    ) => {
      if (result.status === "rejected" && result.reason === "auth_revoked") {
        try {
          await markGoogleAccessExpired(organizationId, mailboxId, credentialRef);
        } catch {
          return { ...result, retryable: true };
        }
      }
      return result;
    };
    const prepared = await gmail.prepare(request, signal);
    if (prepared.status === "rejected") return recordAuthFailure(prepared);
    return {
      status: "ready",
      async send() {
        try {
          const current = await find();
          if (current?.status !== "connected" || current.credentialRef !== credentialRef)
            return { status: "rejected", reason: "mailbox_disconnected", retryable: false };
        } catch (cause) {
          return { status: "rejected", reason: "mailbox_unavailable", retryable: true, cause };
        }
        const result = await prepared.send();
        return result.status === "accepted"
          ? { ...result, senderAddress: address }
          : recordAuthFailure(result);
      },
    };
  },
  async send(request, signal) {
    const prepared = await this.prepare(request, signal);
    return prepared.status === "ready" ? prepared.send() : prepared;
  },
};

export const mailProvider = { sender, recipientGuard };
