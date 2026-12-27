import type { OrgContext } from "@crm/core";
import { NotFoundError } from "@crm/core/errors";
import { organizationSenderId } from "@crm/core/mail/sender-name";
import { createMailService, type MailServiceOptions } from "@crm/core/mail/service";
import {
  type ConversationPage,
  DELIVERY_UNKNOWN,
  MAILBOX_DISCONNECTED,
  type MailParticipant,
  type MailRecordModule,
  OPTED_OUT,
  type OutboxItem,
  PROCESSING_STOPPED,
  type WaitingMail,
} from "@crm/core/mail/types";
import type {
  MailConversationsResponse,
  MailRecordModule as MailRecordName,
} from "@/lib/mail/http-port";
import { getRecordService } from "@/lib/records";
import type { EmailConversation, EmailFolder } from "@/modules/emails/inbox/view-model";
import { mailStates } from "./state";

/** Every module whose records have an Emails card. */
export const recordModules: Record<MailRecordName, MailRecordModule> = {
  Leads: "leads",
  Contacts: "contacts",
  Accounts: "accounts",
  Deals: "deals",
  Quotes: "quotes",
  Invoices: "invoices",
  Sales_Orders: "sales_orders",
  Purchase_Orders: "purchase_orders",
  Vendors: "vendors",
  Cases: "cases",
};
const mailRecordNames = Object.keys(recordModules) as MailRecordName[];
export const isMailRecordName = (name: string | undefined): name is MailRecordName =>
  mailRecordNames.some((known) => known === name);

/** A page ends with this many conversations, or once their text is larger than this. */
const PAGE_SIZE = 50;
const PAGE_BYTES = 4_000_000;
const READ_AT_ONCE = 10;

async function mailSource(ctx: OrgContext): Promise<MailServiceOptions> {
  const { repository } = await mailStates.open(ctx);
  return {
    repository,
    recordAddressLookup: { findByAddress: async () => [] },
    async canReadRecord(actor, module, id) {
      try {
        await getRecordService(actor).get(
          mailRecordNames.find((name) => recordModules[name] === module) as MailRecordName,
          id,
        );
        return true;
      } catch (error) {
        if (error instanceof NotFoundError) return false;
        throw error;
      }
    },
  };
}

export const mailReadSource = { create: mailSource };

export const isOwnConnected = (
  ctx: OrgContext,
  box: { organizationId: string; ownerUserId: string; status: string },
) =>
  box.organizationId === ctx.orgId && box.ownerUserId === ctx.userId && box.status === "connected";

const address = (p: MailParticipant) => ({ name: p.name ?? "", address: p.address });
// Same decimal size convention as the record attachment formatter; no client component import.
const sizeLabel = (bytes: number) =>
  bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** A converted lead's emails belong to its contact. Safe to repeat: a second run finds no links. */
export async function moveLeadMailToContact(ctx: OrgContext, leadId: string, contactId: string) {
  const { repository } = await mailReadSource.create(ctx);
  await repository.moveLinks(
    ctx.orgId,
    { module: "leads", recordId: leadId },
    { module: "contacts", recordId: contactId },
  );
}

const sendFailures = {
  [DELIVERY_UNKNOWN]: "unknown",
  [PROCESSING_STOPPED]: "stopped",
  [OPTED_OUT]: "opted_out",
  [MAILBOX_DISCONNECTED]: "mailbox_disconnected",
  sender_address_changed: "sender_address_changed",
  sender_choice_disabled: "sender_choice_disabled",
  organization_sender_deleted: "organization_sender_deleted",
  organization_sender_forbidden: "organization_sender_forbidden",
} as const;

const stateOf = ({ status, lastError }: OutboxItem): EmailConversation["state"] =>
  status === "queued"
    ? "scheduled"
    : status === "sending"
      ? "sending"
      : lastError && Object.hasOwn(sendFailures, lastError)
        ? sendFailures[lastError as keyof typeof sendFailures]
        : "failed";

export async function listMailConversations(
  ctx: OrgContext,
  scope: EmailFolder | { module: MailRecordName; recordId: string; waiting?: boolean },
  after?: string,
): Promise<MailConversationsResponse> {
  const source = await mailReadSource.create(ctx);
  const { repository } = source;
  const target =
    typeof scope === "string"
      ? null
      : {
          module: recordModules[scope.module],
          recordId: scope.recordId,
          waiting: scope.waiting ?? false,
        };
  if (target && !(await source.canReadRecord(ctx, target.module, target.recordId)))
    throw new NotFoundError();
  const boxes = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  // What is on a record is there for everyone who may read it, with a mailbox or without.
  const connected = Boolean(target) || boxes.some((box) => isOwnConnected(ctx, box));
  if (!target && !boxes.length) return { connected, data: [] };
  // Drafts have their own routes (`mail/drafts`).
  if (scope === "drafts") return { connected, data: [] };

  const service = createMailService(ctx, source);
  const page = { limit: PAGE_SIZE, ...(after === undefined ? {} : { after }) };
  let found: ConversationPage;
  const waiting = new Map<string, WaitingMail>();
  if (scope === "scheduled") {
    const list = await service.listWaiting(page);
    for (const mail of list.waiting) waiting.set(mail.message.id, mail);
    found = {
      ...list,
      conversations: list.waiting.map(({ message, place }) => ({
        mailboxId: message.mailboxId,
        messages: [message],
        place,
      })),
    };
  } else {
    found = await service.listConversations(
      target ?? { folder: scope === "sent" ? "sent" : "inbox" },
      page,
    );
    const drafts = found.conversations.flatMap(({ messages }) =>
      messages.filter(({ folder }) => folder === "draft").map(({ id }) => id),
    );
    if (drafts.length)
      for (const mail of await repository.waitingOf(ctx.orgId, drafts))
        waiting.set(mail.message.id, mail);
  }

  const mine = new Set(boxes.map(({ id }) => id));
  const personalSenders = new Set(
    boxes.filter((box) => isOwnConnected(ctx, box)).map(({ id }) => id),
  );
  const others = found.conversations
    .map(({ mailboxId }) => mailboxId)
    .filter((id) => !mine.has(id));
  const owners = others.length ? await repository.owners(ctx.orgId, [...new Set(others)]) : null;

  const data: EmailConversation[] = [];
  let bytes = 0;
  let next = found.next;
  for (let start = 0; start < found.conversations.length; start += READ_AT_ONCE) {
    if (bytes > PAGE_BYTES) {
      next = found.conversations[start - 1]?.place ?? null;
      break;
    }
    const groups = found.conversations.slice(start, start + READ_AT_ONCE);
    const ids = groups.flatMap(({ messages }) => messages.map(({ id }) => id));
    const contents = await repository.contents(ctx.orgId, ids);
    const files = await repository.attachments(ctx.orgId, ids);
    for (const { mailboxId, messages, replyOrganizationAddressId } of groups) {
      const last = messages.at(-1);
      if (!last) continue;
      const mail = waiting.get(last.id);
      const own = mine.has(mailboxId);
      const owner = owners?.get(mailboxId);
      const replySenderId =
        own && last.folder !== "draft"
          ? replyOrganizationAddressId
            ? organizationSenderId(replyOrganizationAddressId)
            : personalSenders.has(mailboxId)
              ? mailboxId
              : undefined
          : undefined;
      const marked = (mark: "unread" | "starred") =>
        own && messages.some(({ id }) => contents.get(id)?.[mark]);
      data.push({
        id: scope === "scheduled" ? last.id : (last.threadId ?? last.id),
        folder: scope === "scheduled" ? scope : last.folder === "draft" ? "drafts" : last.folder,
        subject: last.subject,
        snippet: last.summary,
        unread: marked("unread"),
        ...(marked("starred") ? { starred: true } : {}),
        ...(own
          ? { shared: messages.every(({ sharedByOwner }) => sharedByOwner) }
          : { owner: { name: owner?.name ?? "", former: owner?.former ?? true } }),
        ...(mail ? { state: stateOf(mail.item) } : {}),
        ...(replySenderId ? { replySenderId } : {}),
        messages: messages.map((row) => {
          const sender = row.from[0];
          if (!sender) throw new Error("Mail message is missing its sender.");
          const body = contents.get(row.id)?.body ?? "";
          bytes += body.length;
          return {
            id: row.id,
            from: address(sender),
            to: row.to.map(address),
            cc: row.cc.map(address),
            date: waiting.get(row.id)?.at ?? row.sentAt ?? row.receivedAt ?? "1970-01-01T00:00:00Z",
            body,
            attachments: files
              .filter((file) => file.organizationId === ctx.orgId && file.messageId === row.id)
              .map(({ id, name, size }) => ({ id, name, sizeLabel: sizeLabel(size) })),
          };
        }),
      });
    }
  }
  return {
    connected,
    data,
    ...(next === null ? {} : { next }),
    ...(found.total === null || found.total === data.length ? {} : { total: found.total }),
  };
}
