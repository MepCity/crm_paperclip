import { z } from "zod";
import type { MailAsked, MailSendingReading } from "./recipient-policy";
import type { MailSenderPolicy } from "./sender-policy";

const id = z.string().min(1).max(256);
const instant = z.string().datetime({ offset: true });
export const mailFolderSchema = z.enum(["inbox", "sent", "draft"]);
export const mailRecordModuleSchema = z.enum([
  "leads",
  "contacts",
  "accounts",
  "deals",
  "quotes",
  "invoices",
  "sales_orders",
  "purchase_orders",
  "vendors",
  "cases",
]);
export type MailFolder = z.infer<typeof mailFolderSchema>;
export type MailRecordModule = z.infer<typeof mailRecordModuleSchema>;
export const MAX_INBOUND_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Strict schemas reject accidental credential-bearing input; only an opaque reference is allowed. */
export const mailboxAddressSchema = z.string().trim().max(254).email();

export const mailboxAccountSchema = z
  .object({
    organizationId: id,
    id,
    ownerUserId: id,
    provider: z.enum(["google"]),
    status: z.enum(["connected", "error", "disconnected"]),
    address: mailboxAddressSchema.nullable().default(null),
    credentialRef: id.nullable(),
    lastSyncAt: instant.nullable(),
    receiveEnabled: z.boolean().optional(),
    /** A safe public reason, never a raw provider error or secret. */
    lastError: z.string().nullable(),
    syncWindowDays: z.number().int().positive().default(30),
    folders: z.array(mailFolderSchema).min(1).default(["inbox", "sent"]),
  })
  .strict();
export type MailboxAccount = z.infer<typeof mailboxAccountSchema>;
export type CreateMailboxAccount = z.input<typeof mailboxAccountSchema>;

export const mailThreadSchema = z
  .object({
    organizationId: id,
    id,
    mailboxId: id,
    source: z.enum(["provider", "headers"]),
    providerThreadKey: id.nullable(),
  })
  .strict();
export type MailThread = z.infer<typeof mailThreadSchema>;

export const mailParticipantSchema = z
  .object({
    address: z.string().trim().email(),
    name: z.string().optional(),
  })
  .strict();
export type MailParticipant = z.infer<typeof mailParticipantSchema>;
export const MAX_REPLY_TO_ADDRESSES = 10;
export const mailMessageSchema = z
  .object({
    organizationId: id,
    id,
    mailboxId: id,
    threadId: id.nullable(),
    providerMessageKey: id,
    organizationAddressId: z.uuid().optional(),
    messageIdHeader: z.string().nullable(),
    inReplyTo: z.string().nullable(),
    references: z.array(z.string()),
    subject: z.string(),
    from: z.array(mailParticipantSchema).min(1),
    replyTo: z.array(mailParticipantSchema).min(1).max(MAX_REPLY_TO_ADDRESSES).optional(),
    to: z.array(mailParticipantSchema),
    cc: z.array(mailParticipantSchema),
    bcc: z.array(mailParticipantSchema),
    sentAt: instant.nullable(),
    receivedAt: instant.nullable(),
    folder: mailFolderSchema,
    summary: z.string(),
    /** Private content-store reference; this module never fetches bytes. */
    bodyRef: id.nullable(),
    sharedByOwner: z.boolean().default(false),
  })
  .strict();
export type MailMessage = z.infer<typeof mailMessageSchema>;
export type UpsertMailMessage = z.input<typeof mailMessageSchema>;

export const mailAttachmentMetaSchema = z
  .object({
    organizationId: id,
    id,
    messageId: id,
    name: z.string().min(1),
    size: z.number().int().nonnegative(),
    contentType: z.string().min(1),
    storage: z.enum(["stored", "not_stored"]),
    blobRef: id.nullable(),
  })
  .strict()
  .refine(
    (row) =>
      row.storage === "stored"
        ? row.size <= MAX_INBOUND_ATTACHMENT_BYTES && row.blobRef !== null
        : row.blobRef === null,
    { message: "Invalid attachment storage metadata." },
  );
export type MailAttachmentMeta = z.infer<typeof mailAttachmentMetaSchema>;

export const mailRecordLinkSchema = z
  .object({
    organizationId: id,
    messageId: id,
    module: mailRecordModuleSchema,
    recordId: id,
    source: z.enum(["auto", "manual"]),
    ambiguous: z.boolean(),
  })
  .strict();
export type MailRecordLink = z.infer<typeof mailRecordLinkSchema>;

export const outboxItemSchema = z
  .object({
    organizationId: id,
    id,
    mailboxId: id,
    organizationAddressId: z.uuid().optional(),
    internalSender: z.literal(true).optional(),
    deliveryMailboxId: id.optional(),
    deliveryMailboxAddress: mailboxAddressSchema.optional(),
    messageId: id,
    status: z.enum(["queued", "sending", "sent", "failed", "cancelled"]),
    attempts: z.number().int().nonnegative(),
    nextAttemptAt: instant.nullable(),
    /** A safe public reason, never a raw provider error or secret. */
    lastError: z.string().nullable(),
    scheduledAt: instant.nullable(),
    /** When it was asked for, to the microsecond; compared with when the permission began. */
    requestedAt: z.string().max(40).nullable().optional(),
    /** The right its writer needs, read again before it leaves; the ordinary one without it. */
    right: z
      .object({
        kind: z.enum(["email", "mass_email", "none"]),
        module: z.string().max(100).nullable(),
      })
      .strict()
      .optional(),
    /** The record of `right.module` it is about, whichever module that is. */
    recordId: id.nullable().optional(),
    /** Names the draft it was sent from together with what its writer had decided then. */
    draftState: id.optional(),
  })
  .strict();
export type OutboxItem = z.infer<typeof outboxItemSchema>;

export const mailboxSyncStateSchema = z
  .object({
    organizationId: id,
    mailboxId: id,
    folder: mailFolderSchema,
    cursor: z.string().nullable(),
    lastSyncedAt: instant.nullable(),
    lastError: z
      .enum(["auth_revoked", "retryable", "permanent", "disconnected", "storage_failed"])
      .nullable(),
  })
  .strict();
export type MailboxSyncState = z.infer<typeof mailboxSyncStateSchema>;

/** Stored in `OutboxItem.lastError` while a send outcome cannot be proved (ADR 0010 Q5). */
export const DELIVERY_UNKNOWN = "delivery_unknown";
/** `lastError` of a message that the compliance settings kept from leaving (ADR 0042). */
export const PROCESSING_STOPPED = "processing_stopped";
/** `lastError` of a message to somebody who unsubscribed (ADR 0051). */
export const OPTED_OUT = "opted_out";
/** The lock shared by operations that queue mail or change a connection. */
export const mailboxOwnerKey = (userId: string) => `mailbox-owner:${userId}`;

/** The queue only allows [A-Za-z0-9_-] in kinds, so the issue's `mail.send` is `mail_send`. */
export const MAIL_SEND_JOB_KIND = "mail_send";

/** The account was disconnected before the message was sent. */
export const MAILBOX_DISCONNECTED = "mailbox_disconnected";
/** The writer is no longer a member of the organization. */
export const MEMBER_REMOVED = "member_removed";

export interface MailSnapshot {
  mailboxes: readonly MailboxAccount[];
  threads: readonly MailThread[];
  messages: readonly MailMessage[];
  attachments: readonly MailAttachmentMeta[];
  links: readonly MailRecordLink[];
  outbox: readonly OutboxItem[];
}

/** The text of a message; `bodyHtml` is the same text with its design. */
export interface MailBody {
  body: string;
  bodyHtml?: string;
  /** The e-mail template the images of the text belong to, instead of a draft of the writer. */
  templateId?: string;
}
/** What the owner of a mailbox has marked; it means nothing to others who may read a message. */
export interface MailMarks {
  unread: boolean;
  starred: boolean;
}
export interface MailContent extends MailBody, MailMarks {
  inbound?: boolean;
  oversized?: boolean;
}
/** Whose mailbox it is. `name` is null when the person cannot be found any more. */
export interface MailOwner {
  userId: string;
  name: string | null;
  /** No longer a member of the organization; what is on records stays. */
  former: boolean;
}
export type MailRecordRef = Pick<MailRecordLink, "module" | "recordId">;

/** Which messages a list is about: `waiting` asks for what a record's list leaves out. */
export type ConversationScope =
  | { folder: "inbox" | "sent" }
  | (MailRecordRef & { waiting?: boolean });
export interface ConversationQuery {
  viewerId: string;
  scope: ConversationScope;
  /** Folder scope: records the viewer may read. Mail another member shared is listed for these. */
  readable: readonly MailRecordRef[];
  limit: number;
  /** `next` of the page before. */
  after?: string;
}
export interface MailConversation {
  mailboxId: string;
  replyOrganizationAddressId?: string;
  /** Oldest first; only those the scope and the viewer's rights include. */
  messages: MailMessage[];
  /** `after` of a page that starts behind this one. */
  place: string;
}
export interface ConversationPage {
  /** Newest first. */
  conversations: MailConversation[];
  next: string | null;
  /** Of all pages; known on the first one only. */
  total: number | null;
}
/** A message that was not sent yet or could not be; `at` is when it is or was due. */
export interface WaitingMail {
  item: OutboxItem;
  message: MailMessage;
  at: string;
  /** `after` of a page that starts behind this one. */
  place: string;
}
export interface WaitingPage {
  /** What is due first comes first. */
  waiting: WaitingMail[];
  next: string | null;
  total: number | null;
}

/** `unknown` is a failed item whose delivery could not be ruled out. */
export type OutboxState = OutboxItem["status"] | "unknown";

/**
 * Trusted connector/storage port of all mailboxes of an organization; never expose directly to an
 * HTTP caller. Only `conversations` and `waiting` know a viewer; the mail service checks the rest.
 */
export interface OrganizationMailSender {
  id: string;
  address: string;
  displayName: string;
  deliveryMailboxId: string;
  deliveryMailboxAddress?: string;
  credentialRef: string;
}

export interface MailRepository {
  /** Whom the organization may write to; undefined when nothing is stored. */
  mailSending?(organizationId: string, asked?: MailAsked): Promise<MailSendingReading | undefined>;
  /** Whether the writer has the right now; without it nobody's is known, as in plain memory. */
  writerMay?(organizationId: string, writer: NonNullable<MailAsked["writer"]>): Promise<boolean>;
  senderPolicy?(organizationId: string, userId: string): Promise<MailSenderPolicy | undefined>;
  replyOrganizationSender?(
    organizationId: string,
    mailboxId: string,
    threadId: string,
  ): Promise<string | null>;
  /** Live identity of a member's personal mailbox. */
  personalMailIdentity?(
    organizationId: string,
    userId: string,
  ): Promise<{ email: string; name: string } | null>;
  /** Trusted sender lookup. lock is used within the transaction that queues an intent. */
  organizationMailSenders?(
    organizationId: string,
    userId: string,
    addressId?: string,
    lock?: boolean,
  ): Promise<OrganizationMailSender[]>;

  /** Runs `work` alone for its key. Durable storage keeps all of its writes or none. */
  transaction<T>(organizationId: string, key: string, work: () => Promise<T>): Promise<T>;

  createMailbox(input: CreateMailboxAccount): Promise<MailboxAccount>;
  /** Replaces the connection while keeping the mailbox and its mail. */
  connectMailbox(
    organizationId: string,
    mailboxId: string,
    address: string,
    credentialRef: string,
  ): Promise<void>;
  /** Ends the active connection and cancels all queued sends in the same transaction. */
  disconnectMailbox(organizationId: string, mailboxId: string): Promise<void>;
  findMailbox(organizationId: string, mailboxId: string): Promise<MailboxAccount | undefined>;
  mailboxesOf(organizationId: string, ownerUserId: string): Promise<MailboxAccount[]>;
  /** By mailbox id. */
  owners(organizationId: string, mailboxIds: readonly string[]): Promise<Map<string, MailOwner>>;
  getSyncState(
    organizationId: string,
    mailboxId: string,
    folder: MailFolder,
  ): Promise<MailboxSyncState>;
  putSyncState(input: MailboxSyncState): Promise<MailboxSyncState>;
  setMailboxStatus(
    organizationId: string,
    mailboxId: string,
    status: MailboxAccount["status"],
    lastError: string | null,
  ): Promise<void>;

  putThread(input: MailThread): Promise<MailThread>;
  /** Insert-only by tenant/mailbox/provider key. A replay returns the original unchanged. */
  upsertMessage(input: UpsertMailMessage): Promise<MailMessage>;
  findMessage(organizationId: string, messageId: string): Promise<MailMessage | undefined>;
  conversations(organizationId: string, query: ConversationQuery): Promise<ConversationPage>;
  /** Records linked to what other members shared in a folder: whether they open it is up to them. */
  sharedRecords(
    organizationId: string,
    viewerId: string,
    folder: MailFolder,
  ): Promise<MailRecordRef[]>;
  /** An inbox message since then that is linked to the record or comes from the address. */
  hasReply(
    organizationId: string,
    from: MailRecordRef & { address: string | null; since: Date; viewerId?: string },
  ): Promise<boolean>;
  setShared(organizationId: string, messageId: string, shared: boolean): Promise<void>;
  /** All of these messages or, if one is missing, none. */
  setMarks(
    organizationId: string,
    messageIds: readonly string[],
    marks: Partial<MailMarks>,
  ): Promise<void>;
  /** The text behind a message's `bodyRef`. A ref names its content, so a second put is ignored. */
  putBody(organizationId: string, mailboxId: string, ref: string, body: MailBody): Promise<void>;
  /** By message id. */
  contents(
    organizationId: string,
    messageIds: readonly string[],
    metadataOnly?: boolean,
  ): Promise<Map<string, MailContent>>;

  putAttachment(input: MailAttachmentMeta): Promise<MailAttachmentMeta>;
  attachments(organizationId: string, messageIds: readonly string[]): Promise<MailAttachmentMeta[]>;

  putLink(input: MailRecordLink): Promise<MailRecordLink>;
  links(organizationId: string, messageIds: readonly string[]): Promise<MailRecordLink[]>;
  removeLink(
    organizationId: string,
    messageId: string,
    module: MailRecordModule,
    recordId: string,
  ): Promise<void>;
  /** Every message of `from` belongs to `to` afterwards. */
  moveLinks(organizationId: string, from: MailRecordRef, to: MailRecordRef): Promise<void>;

  putOutboxItem(input: OutboxItem): Promise<OutboxItem>;
  findOutboxItem(organizationId: string, id: string): Promise<OutboxItem | undefined>;
  /** What was sent from a draft in this state. */
  outboxOfDraft(organizationId: string, draftState: string): Promise<OutboxItem[]>;
  /** These failed for good: the draft in that state may be sent anew. */
  forgetDraftOf(organizationId: string, ids: readonly string[]): Promise<void>;
  /**
   * Changes the item if it is in one of these states and, if given, still planned for `planned`;
   * undefined when somebody else was faster.
   */
  moveOutboxItem(
    organizationId: string,
    id: string,
    from: readonly OutboxState[],
    change: Pick<OutboxItem, "status"> &
      Partial<
        Pick<
          OutboxItem,
          | "attempts"
          | "lastError"
          | "scheduledAt"
          | "requestedAt"
          | "deliveryMailboxId"
          | "deliveryMailboxAddress"
        >
      >,
    planned?: OutboxItem["scheduledAt"],
  ): Promise<OutboxItem | undefined>;
  waiting(
    organizationId: string,
    query: { ownerUserId: string; limit: number; after?: string },
  ): Promise<WaitingPage>;
  /** Of these messages, those that wait or failed. */
  waitingOf(organizationId: string, messageIds: readonly string[]): Promise<WaitingMail[]>;
}

export interface RecordAddressMatch {
  organizationId: string;
  module: MailRecordModule;
  recordId: string;
  address: string;
}
/** Return email-field matches only; service independently verifies tenant and exact address. */
export interface RecordAddressLookup {
  findByAddress(
    organizationId: string,
    normalizedAddress: string,
  ): Promise<readonly RecordAddressMatch[]>;
}
