import { systemOrgContext, withOrg } from "@crm/core";
import type { MailParticipant } from "@crm/core/mail";
import { createGmailConnector, createGmailMailSender } from "@crm/core/mail/gmail";
import type { MailRejected, MailSender, MailSendRequest } from "@crm/core/mail/outbox";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { mailSenderName } from "@crm/core/mail/sender-name";
import { mailSenderPolicy, senderPolicyFailure } from "@crm/core/mail/sender-policy";
import { normalizeMailAddress } from "@crm/core/mail/service";
import {
  createPostgresCredentialStore,
  loadPostgresSendContent,
  markGoogleAccessExpired,
} from "@crm/core/mail/storage";
import { MAILBOX_DISCONNECTED, type MailRepository } from "@crm/core/mail/types";
import { sql } from "@crm/db";
import { blobs } from "@/server/documents/service";
import { googleMailConfig } from "./google-connection";
import { recipientGuard } from "./sending";
import { mailStates } from "./state";

export async function organizationSenderFailure(orgId: string, id: string) {
  const {
    rows: [row],
  } = await withOrg(systemOrgContext(orgId), (tx) =>
    tx.execute(sql`
    SELECT public.organization_mail_sender_usable(a.id) AS usable
    FROM organization_email_addresses a
    WHERE a.organization_id = ${orgId} AND a.id::text = ${id}`),
  );
  return !row
    ? "organization_sender_deleted"
    : row.usable
      ? "organization_sender_forbidden"
      : MAILBOX_DISCONNECTED;
}

const rejected = (reason: string): MailRejected => ({
  status: "rejected",
  reason,
  retryable: false,
});

async function deliveryOf(
  repository: MailRepository,
  request: MailSendRequest,
): Promise<
  MailRejected | { id: string; address: string; credentialRef: string; from: MailParticipant }
> {
  const { organizationId, mailboxId, organizationAddressId } = request;
  const writer = await repository.findMailbox(organizationId, mailboxId);
  if (!writer) return rejected("mailbox_unavailable");
  if (!request.internalSender) {
    const policy = await mailSenderPolicy(repository, organizationId, writer.ownerUserId);
    const failure = senderPolicyFailure(policy, organizationAddressId ?? null, true);
    if (failure) return rejected(failure);
  }

  if (organizationAddressId) {
    const [sender] =
      (await repository.organizationMailSenders?.(
        organizationId,
        writer.ownerUserId,
        organizationAddressId,
      )) ?? [];
    if (!sender)
      return rejected(await organizationSenderFailure(organizationId, organizationAddressId));
    if (!sender.deliveryMailboxAddress) return rejected("mailbox_unavailable");
    return {
      id: sender.deliveryMailboxId,
      address: sender.deliveryMailboxAddress,
      credentialRef: sender.credentialRef,
      from: { address: sender.address, name: mailSenderName(sender.displayName) ?? "CRM" },
    };
  }

  if (writer.status !== "connected" || !writer.credentialRef) return rejected(MAILBOX_DISCONNECTED);
  const identity = await repository.personalMailIdentity?.(organizationId, writer.ownerUserId);
  const address = writer.address ?? identity?.email;
  if (!identity || !address) return rejected("mailbox_unavailable");
  const writtenAddress = request.message.from[0]?.address;
  if (writtenAddress && normalizeMailAddress(address) !== normalizeMailAddress(writtenAddress))
    return rejected("sender_address_changed");
  return {
    id: writer.id,
    address,
    credentialRef: writer.credentialRef,
    from: { address, name: mailSenderName(identity.name) ?? "CRM" },
  };
}

const sender: Required<MailSender> = {
  async prepare(request, signal) {
    const options = googleMailConfig();
    if (!options) return rejected("not_connected");
    const { organizationId } = request;
    const { repository } = await mailStates.open({ orgId: organizationId });
    const delivery = await deliveryOf(repository, request);
    if ("status" in delivery) return delivery;
    const { id, address, credentialRef, from } = delivery;
    const gmail = createGmailMailSender({
      connector: createGmailConnector({
        ...options,
        credentials: createPostgresCredentialStore(organizationId),
      }),
      resolveMailbox: async () => ({
        organizationId,
        id,
        credentialRef,
        address: from.address,
        from,
      }),
      loadContent: (input) => loadPostgresSendContent(input, blobs),
      recipientGuard,
    });
    const recordAuthFailure = async <T extends Awaited<ReturnType<MailSender["send"]>>>(
      result: T,
    ) => {
      if (result.status === "rejected" && result.reason === "auth_revoked") {
        try {
          await markGoogleAccessExpired(organizationId, id, credentialRef);
          if (request.organizationAddressId) return { ...result, reason: MAILBOX_DISCONNECTED };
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
      ...(request.organizationAddressId ? { deliveryMailbox: { id, address } } : {}),
      async send() {
        try {
          const current = await deliveryOf(repository, request);
          if ("status" in current) return current;
          if (
            current.id !== id ||
            current.address !== address ||
            current.credentialRef !== credentialRef
          )
            return rejected(MAILBOX_DISCONNECTED);
          if (current.from.name !== from.name || current.from.address !== from.address)
            return { status: "rejected", reason: "sender_changed", retryable: true };
          // The setting may have been closed since the message was prepared.
          const { to, cc, bcc } = request.message;
          await recipientGuard([...to, ...cc, ...bcc], organizationId);
        } catch (cause) {
          const refusal = mailSendingRefusal(cause);
          if (refusal) return rejected(refusal);
          return { status: "rejected", reason: "mailbox_unavailable", retryable: true, cause };
        }
        const result = await prepared.send();
        return result.status === "accepted"
          ? { ...result, sender: from }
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
