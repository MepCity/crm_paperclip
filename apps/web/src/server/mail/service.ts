import type { OrgContext } from "@crm/core";
import { NotFoundError } from "@crm/core/errors";
import { createMailService, type MailServiceOptions } from "@crm/core/mail/service";
import type { MailParticipant, MailRecordModule } from "@crm/core/mail/types";
import { getRecordService } from "@/lib/records";
import type { EmailConversation, EmailFolder } from "@/modules/emails/inbox/view-model";
import { getMailState } from "./state";

export interface MailReadSource extends MailServiceOptions {
  /** Interim body/read-state adapter, consulted only after core authorizes a message. */
  readContent(messageId: string): Promise<{ body: string; unread: boolean }>;
}

async function fixtureSource(ctx: OrgContext): Promise<MailReadSource> {
  const { repository, content } = await getMailState(ctx);
  return {
    repository,
    recordAddressLookup: { findByAddress: async () => [] },
    async canReadRecord(actor, module, id) {
      try {
        await getRecordService(actor).get(
          { leads: "Leads", contacts: "Contacts", accounts: "Accounts", deals: "Deals" }[module] as
            | "Leads"
            | "Contacts"
            | "Accounts"
            | "Deals",
          id,
        );
        return true;
      } catch (error) {
        if (error instanceof NotFoundError) return false;
        throw error;
      }
    },
    async readContent(id) {
      return content.get(id) ?? { body: "", unread: false };
    },
  };
}

export const mailReadSource = { create: fixtureSource };

export const isOwnConnected = (
  ctx: OrgContext,
  box: { organizationId: string; ownerUserId: string; status: string },
) =>
  box.organizationId === ctx.orgId && box.ownerUserId === ctx.userId && box.status === "connected";

const address = (p: MailParticipant) => ({ name: p.name ?? "", address: p.address });
// Same decimal size convention as the record attachment formatter; no client component import.
const sizeLabel = (bytes: number) =>
  bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

export type MailRecordName = "Leads" | "Contacts" | "Accounts" | "Deals";
const recordModules: Record<MailRecordName, MailRecordModule> = {
  Leads: "leads",
  Contacts: "contacts",
  Accounts: "accounts",
  Deals: "deals",
};

/** A converted lead's emails belong to its contact. Safe to repeat: a second run finds no links. */
export async function moveLeadMailToContact(ctx: OrgContext, leadId: string, contactId: string) {
  const { repository } = await mailReadSource.create(ctx);
  const { links } = await repository.read(ctx.orgId);
  for (const link of links) {
    if (link.module !== "leads" || link.recordId !== leadId) continue;
    // Add before removing, so a failure in between never leaves a message unlinked.
    await repository.putLink({ ...link, module: "contacts", recordId: contactId });
    await repository.removeLink(ctx.orgId, link.messageId, "leads", leadId);
  }
}

export async function listMailConversations(
  ctx: OrgContext,
  scope: EmailFolder | { module: MailRecordName; recordId: string },
) {
  const source = await mailReadSource.create(ctx);
  const target = typeof scope === "string" ? null : scope;
  if (target && !(await source.canReadRecord(ctx, recordModules[target.module], target.recordId))) {
    throw new NotFoundError();
  }
  const snapshot = await source.repository.read(ctx.orgId);
  const connected = snapshot.mailboxes.some((box) => isOwnConnected(ctx, box));
  if (!connected) return { connected: false, data: [] };
  // Drafts have their own routes (`mail/drafts`); scheduled mail has no read model yet.
  if (scope === "drafts" || scope === "scheduled") return { connected: true, data: [] };
  const service = createMailService(ctx, source);
  const groups = new Map<string, EmailConversation>();
  const linkedIds = new Set(
    snapshot.links
      .filter(
        (link) =>
          target &&
          link.organizationId === ctx.orgId &&
          link.module === recordModules[target.module] &&
          link.recordId === target.recordId,
      )
      .map((link) => link.messageId),
  );
  const rows = (await service.listMessages()).filter((m) =>
    target ? linkedIds.has(m.id) : m.folder === scope,
  );
  rows.sort(
    (a, b) =>
      Date.parse(a.sentAt ?? a.receivedAt ?? "1970-01-01T00:00:00Z") -
        Date.parse(b.sentAt ?? b.receivedAt ?? "1970-01-01T00:00:00Z") || a.id.localeCompare(b.id),
  );
  for (const row of rows) {
    const sender = row.from[0];
    if (!sender) throw new Error("Mail message is missing its sender.");
    const content = await source.readContent(row.id);
    // Separate singleton/thread keys avoid collisions; never combine different mailboxes.
    const key = JSON.stringify([
      row.mailboxId,
      row.threadId === null ? "message" : "thread",
      row.threadId ?? row.id,
    ]);
    const previous = groups.get(key);
    const message = {
      id: row.id,
      from: address(sender),
      to: row.to.map(address),
      cc: row.cc.map(address),
      date: row.sentAt ?? row.receivedAt ?? "1970-01-01T00:00:00Z",
      body: content.body,
      attachments: (await service.listAttachments(row.id)).map((a) => ({
        id: a.id,
        name: a.name,
        sizeLabel: sizeLabel(a.size),
      })),
    };
    groups.set(key, {
      id: row.threadId ?? row.id,
      folder: row.folder === "draft" ? "drafts" : row.folder,
      subject: row.subject,
      snippet: row.summary,
      unread: content.unread || (previous?.unread ?? false),
      messages: [...(previous?.messages ?? []), message],
    });
  }
  const data = [...groups.values()].sort((a, b) => {
    const latest = (c: EmailConversation) =>
      Date.parse(c.messages.at(-1)?.date ?? "1970-01-01T00:00:00Z");
    return latest(b) - latest(a) || a.id.localeCompare(b.id);
  });
  return { connected: true, data };
}
