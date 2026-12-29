import { composeMime, type MimeAttachment } from "../../mime";
import type { MailRejected, MailSender, MailSendRequest, OutboxOptions } from "../../outbox";
import { mailSendingRefusal } from "../../recipient-policy";
import type { MailParticipant } from "../../types";
import { withUnsubscribeLinks } from "../../unsubscribe";
import type { createGmailConnector } from "./gmail-connector";
import { ConnectorError, type ConnectorMailbox } from "./port";

export interface GmailMailSenderOptions {
  connector: ReturnType<typeof createGmailConnector>;
  /** Trusted tenant-scoped lookup of the personal address or authorized organization sender. */
  resolveMailbox(
    organizationId: string,
    mailboxId: string,
  ): Promise<ConnectorMailbox & { address: string; from?: MailParticipant }>;
  /** Trusted content loader; resolves bodyRef and attachment blobRefs within this tenant. */
  loadContent(request: MailSendRequest): Promise<{
    text?: string;
    html?: string;
    attachments: MimeAttachment[];
    providerThreadId?: string;
    providerAccount?: string;
  }>;
  recipientGuard: NonNullable<OutboxOptions["recipientGuard"]>;
}

/** Provider submission only; composeMime and stored/rendered copies remain BCC-free. */
function submissionMime(raw: string, bcc: MailParticipant[], fromAddress: string): string {
  if (bcc.length === 0) return raw;
  // Reuse MIME address validation, encoding and folding rather than interpolating input.
  const validation = composeMime({ from: { address: fromAddress }, to: bcc, subject: "" });
  const header = /^To:([^\r\n]*(?:\r\n[ \t][^\r\n]*)*)/m.exec(validation)?.[1];
  if (!header) throw new Error("Invalid blind recipients");
  return `Bcc:${header}\r\n${raw}`;
}

export function createGmailMailSender(options: GmailMailSenderOptions): Required<MailSender> {
  const rejected = (reason: string, retryable = false, cause?: unknown): MailRejected => ({
    status: "rejected",
    reason,
    retryable,
    ...(cause === undefined ? {} : { cause }),
  });
  const refused = (error: ConnectorError) =>
    rejected(
      error.code === "permanent" ? "provider_rejected" : error.code,
      error.code === "retryable",
      error.cause,
    );
  return {
    async prepare(request, signal) {
      if (signal?.aborted) return rejected("send_cancelled", true);
      const recipients = [...request.message.to, ...request.message.cc, ...request.message.bcc];
      const permit = async () => {
        await options.recipientGuard(recipients, request.organizationId, {
          at: null,
          ...request.asked,
        });
      };
      try {
        await permit();
      } catch (error) {
        const refusal = mailSendingRefusal(error);
        return refusal ? rejected(refusal) : rejected("not_sent", true, error);
      }
      let mailbox: Awaited<ReturnType<GmailMailSenderOptions["resolveMailbox"]>>;
      let content: Awaited<ReturnType<GmailMailSenderOptions["loadContent"]>>;
      try {
        mailbox = await options.resolveMailbox(request.organizationId, request.mailboxId);
        if (
          mailbox.organizationId !== request.organizationId ||
          (!request.organizationAddressId && mailbox.id !== request.mailboxId)
        ) {
          return rejected("mailbox_unavailable");
        }
      } catch (error) {
        return rejected("mailbox_unavailable", true, error);
      }
      try {
        content = await options.loadContent(request);
      } catch (error) {
        return rejected("content_unavailable", true, error);
      }
      const sameMailbox = mailbox.id === request.mailboxId;
      let raw: string;
      try {
        const linked = withUnsubscribeLinks(request.organizationId, recipients, content);
        content = linked.content;
        raw = composeMime({
          from: mailbox.from ?? { address: mailbox.address, name: request.message.from[0]?.name },
          to: request.message.to,
          cc: request.message.cc,
          bcc: request.message.bcc,
          subject: request.message.subject,
          text: content.text ?? (content.html === undefined ? request.message.summary : undefined),
          html: content.html,
          attachments: content.attachments,
          unsubscribeUrl: linked.url,
          messageId: request.message.messageIdHeader ?? undefined,
          inReplyTo: request.message.inReplyTo ?? undefined,
          references: request.message.references,
        });
        raw = submissionMime(raw, request.message.bcc, mailbox.address);
      } catch {
        return rejected("invalid_message");
      }
      if (signal?.aborted) return rejected("send_cancelled", true);
      try {
        await options.connector.authorize(mailbox, signal);
      } catch (error) {
        return error instanceof ConnectorError
          ? refused(error)
          : rejected("mailbox_unavailable", true, error);
      }
      return {
        status: "ready",
        async send() {
          if (signal?.aborted) return rejected("send_cancelled", true);
          try {
            const sent = await options.connector.sendRaw(
              mailbox,
              raw,
              signal,
              sameMailbox ? content.providerThreadId : undefined,
              () =>
                permit().catch((error: unknown) => {
                  // Not read: this request is not made, and nothing was accepted before it.
                  if (mailSendingRefusal(error)) throw error;
                  throw new ConnectorError("retryable", null, error);
                }),
            );
            const providerThreadKey =
              sameMailbox && sent.providerThreadKey && content.providerAccount
                ? `${content.providerAccount}:${sent.providerThreadKey}`
                : undefined;
            return {
              status: "accepted",
              providerMessageId: sent.providerMessageKey,
              ...(providerThreadKey ? { providerThreadKey } : {}),
            };
          } catch (error) {
            const refusal = mailSendingRefusal(error);
            if (refusal) return rejected(refusal);
            return error instanceof ConnectorError ? refused(error) : { status: "unknown" };
          }
        },
      };
    },
    async send(request, signal) {
      const prepared = await this.prepare(request, signal);
      return prepared.status === "ready" ? prepared.send() : prepared;
    },
  };
}
