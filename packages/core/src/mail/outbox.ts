import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { resolveAllowedType } from "../attachments/file-policy";
import { isDatabaseFailure } from "../database-failure";
import { AppError, ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import {
  type EnqueueJob,
  type Job,
  JobCatalog,
  JobExecutionError,
  type JobFence,
  type JobQueue,
} from "../jobs";
import { isOptedOut, isRestricted, recordRestrictions } from "../records/restrictions";
import { parseDomain } from "../security/domain-model";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { buildImportNotifyEmail } from "../transfer/notify-email";
import type { ImportJob } from "../transfer/types";
import { type MailAsked, type MailRight, mailSendingRefusal } from "./recipient-policy";
import { replyHeaders } from "./reply";
import { mailSenderName, organizationAddressId } from "./sender-name";
import {
  mailSenderPolicy,
  ownedReplyMessage,
  replySenderId,
  senderPolicyError,
  senderPolicyFailure,
} from "./sender-policy";
import { createMailService, type MailServiceOptions } from "./service";
import { mailSyncJobDefinition } from "./sync";
import {
  DELIVERY_UNKNOWN,
  MAIL_SEND_JOB_KIND,
  MAILBOX_DISCONNECTED,
  MAX_INBOUND_ATTACHMENT_BYTES,
  type MailBody,
  type MailboxAccount,
  type MailMessage,
  type MailParticipant,
  type MailRepository,
  mailboxOwnerKey,
  mailParticipantSchema,
  mailRecordModuleSchema,
  OPTED_OUT,
  type OutboxItem,
  type OutboxState,
  PROCESSING_STOPPED,
} from "./types";

/** ADR 0009 Q7: total size of the attachments of one outgoing message. */
export const MAX_OUTBOUND_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_OUTBOUND_RECIPIENTS = 100;
export { MAIL_SEND_JOB_KIND };
export const MAIL_SEND_JOB_VERSION = 1;

export const mailSendJobDefinition = {
  kind: MAIL_SEND_JOB_KIND,
  version: MAIL_SEND_JOB_VERSION,
  referenceKeys: ["outboxId"],
  /** A crash after possible provider acceptance must never replay the effect. */
  retrySafe: false,
} as const;
export function createMailJobCatalog(): JobCatalog {
  return new JobCatalog([mailSendJobDefinition, mailSyncJobDefinition]);
}

export interface OutboundAttachment {
  id: string;
  name: string;
  size: number;
  contentType: string;
  blobRef: string;
}

/**
 * What the sender port receives. Never contains credentials; the adapter resolves them.
 * The mailbox owns the message. An organization sender selects a separate delivery credential.
 */
export interface MailSendRequest {
  organizationId: string;
  mailboxId: string;
  messageId: string;
  organizationAddressId?: string;
  internalSender?: true;
  /** When the mail was asked for and in whose name, for the last checks of the permission. */
  asked?: MailAsked;
  /** Stable intent key (the outbox id): use it as the provider idempotency key if supported. */
  idempotencyKey: string;
  message: Pick<MailMessage, "subject" | "from" | "to" | "cc" | "bcc" | "summary" | "bodyRef"> & {
    messageIdHeader?: string;
    inReplyTo?: string;
    references?: string[];
    threadId?: string;
  };
  attachments: readonly OutboundAttachment[];
}
/** Provider certainly did not send. `reason` must be a safe public code; `cause` is never stored. */
export type MailRejected = {
  status: "rejected";
  reason: string;
  retryable: boolean;
  cause?: unknown;
};
export type MailSendResult =
  | {
      status: "accepted";
      providerMessageId: string;
      senderAddress?: string;
      providerThreadKey?: string;
      sender?: MailParticipant;
    }
  | MailRejected
  | { status: "unknown" };
/** Trusted provider port; createGmailMailSender provides the Gmail adapter. */
export interface MailSender {
  /**
   * Reads and signs in to all that sending needs, without giving the message to the provider. The
   * message still waits meanwhile, so whatever fails here leaves no doubt.
   */
  prepare?(
    request: MailSendRequest,
    signal?: AbortSignal,
  ): Promise<
    | MailRejected
    | {
        status: "ready";
        deliveryMailbox?: { id: string; address: string };
        send(): Promise<MailSendResult>;
      }
  >;
  send(request: MailSendRequest, signal?: AbortSignal): Promise<MailSendResult>;
}

export interface OutboxOptions extends MailServiceOptions {
  queue: JobQueue;
  sender: MailSender;
  /** Set only by trusted callers that send notices to staff. */
  internalSender?: true;
  renderAutomationTemplate?: (
    ctx: OrgContext,
    record: { module: string; id: string },
    templateId: string | null | undefined,
  ) => Promise<{
    subject: string;
    body: string;
    bodyHtml: string;
    templateId: string;
    attachments: OutboundAttachment[];
  } | null>;
  now?: () => Date;
  onSent?: (
    message: MailMessage,
    links: readonly { module: string; recordId: string }[],
  ) => Promise<void>;
  /** When the mail was asked for or came due; the moment of the call without it. */
  requestedAt?: string | null;
  /**
   * The right the writer needs; for this module instead of the one of the record, if it names one.
   * The ordinary one without it, and none for a notice.
   */
  right?: { kind: MailRight["kind"]; module?: string | null };
  /**
   * Throws a `mailSendingError` when the organization may not write to these people, or not any
   * more since the mail was asked for, or when the writer lacks the right; answers that moment. Asked with every envelope recipient
   * when a message is written, when it is stored, when it is taken to be sent, and before every
   * request to the provider.
   */
  recipientGuard?: (
    recipients: readonly MailParticipant[],
    organizationId: string,
    asked?: MailAsked,
  ) => string | undefined | Promise<string | undefined>;
}

const opaque = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const composeMailSchema = z
  .object({
    idempotencyKey: opaque,
    mailboxId: z.string().min(1).max(256).optional(),
    from: mailParticipantSchema.default({ address: "notifications@crm.invalid" }),
    to: z.array(mailParticipantSchema).default([]),
    cc: z.array(mailParticipantSchema).default([]),
    bcc: z.array(mailParticipantSchema).default([]),
    subject: z.string().max(998),
    summary: z.string().max(2000).default(""),
    /** Private content-store reference to the body. */
    bodyRef: z.string().min(1).max(256).nullable().default(null),
    replyToMessageId: z.string().min(1).max(256).optional(),
    attachments: z
      .array(
        z
          .object({
            id: opaque,
            name: z.string().min(1).max(255),
            size: z.number().int().nonnegative(),
            contentType: z.string().min(1),
            blobRef: z.string().min(1).max(256),
          })
          .strict(),
      )
      .max(50)
      .default([]),
    scheduledAt: z.string().datetime({ offset: true }).nullable().default(null),
  })
  .strict();
export type ComposeMail = z.input<typeof composeMailSchema>;

/** The mailbox a member sends from, if one is connected. */
export async function connectedMailbox(
  repository: Pick<MailRepository, "mailboxesOf">,
  organizationId: string,
  ownerUserId: string,
): Promise<MailboxAccount | undefined> {
  const boxes = await repository.mailboxesOf(organizationId, ownerUserId);
  return boxes.find((box) => box.status === "connected");
}

/** PostgreSQL text cannot hold this character, and no mail needs it. */
function withoutNul<T>(value: T): T {
  if (typeof value === "string") return value.replaceAll("\u0000", "") as T;
  if (Array.isArray(value)) return value.map(withoutNul) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, entry]) => [name, withoutNul(entry)]),
  ) as T;
}

/** A further job for a message that has one already; only one of them can send it. */
const sendAgain = (outboxId: string, runAt?: number, key: string = randomUUID()): EnqueueJob => ({
  kind: MAIL_SEND_JOB_KIND,
  payloadVersion: MAIL_SEND_JOB_VERSION,
  payload: { outboxId },
  idempotencyKey: key,
  ...(runAt === undefined ? {} : { runAt }),
});
/** One new job for each that ended without sending, however often this is repeated. */
const afterJob = (outboxId: string, job: Job) =>
  createHash("sha256").update(`${outboxId}:${job.id}`).digest("hex");

const safeCode = /^[a-z_]{1,64}$/;
const codeOf = ({ reason }: MailRejected) => (safeCode.test(reason) ? reason : "rejected");
const failureOf = ({ retryable, cause }: MailRejected) =>
  new JobExecutionError(
    retryable ? { code: "transient", retryable } : { code: "permanent", retryable },
    cause,
  );

function invalid(field: string, message: string, reason: "invalid" | "limit" = "invalid") {
  return new ValidationError({ [field]: [message] }, message, reason);
}

/** Refuses a message to somebody whom the compliance settings allow none (ADR 0042). */
const assertMayReceive = async (
  ctx: Pick<OrgContext, "orgId">,
  message: Pick<MailMessage, "to" | "cc" | "bcc">,
) => {
  const addresses = (people: readonly MailParticipant[]) => people.map(({ address }) => address);
  await recordRestrictions()?.assertMail(ctx, {
    to: addresses(message.to),
    cc: addresses(message.cc),
    bcc: addresses(message.bcc),
  });
};

const NO_RIGHT: MailRight = { kind: "none", module: null };
/** Of a message that says nothing about it. */
const ORDINARY_RIGHT: MailRight = { kind: "email", module: null };
/** What is stored with a message about who asked for it. */
interface Asked {
  /** Null when nobody knows, which keeps it from leaving. */
  requestedAt: string | null;
  right?: MailRight;
  record?: { module: string; recordId: string };
  addressId?: string;
  replyTo?: MailMessage;
  /** The draft it is sent from, in the state it was sent (`OutboxItem.draftState`). */
  draftState?: string;
}

const SYSTEM_NOTICE_MAILBOX = "system-notices";
// System notices have their own transport. A personal mailbox sender cannot send them.
const systemNoticeTransport: { sender?: MailSender } = {};

export function createMailOutbox(
  context: OrgContext,
  options: Pick<OutboxOptions, "repository" | "queue"> & Partial<OutboxOptions>,
) {
  const ctx = { ...context };
  const repo: MailRepository = options.repository;
  async function ownConnectedMailbox(mailboxId: string): Promise<MailboxAccount> {
    const box = await repo.findMailbox(ctx.orgId, mailboxId);
    // Not-yours and not-found look identical so mailbox ids cannot be probed.
    if (box?.organizationId !== ctx.orgId || box.ownerUserId !== ctx.userId)
      throw new NotFoundError();
    if (box.status !== "connected") throw invalid("mailboxId", "The mailbox is not connected.");
    return box;
  }

  const now = () => (options.now ?? (() => new Date()))();
  const late = () =>
    new ConflictError(
      errorText("mailLeft", "This message is being sent or has been sent; it cannot be changed."),
    );
  /** Works on a waiting message of the member, alone; not-yours and not-found look identical. */
  async function own<T>(
    messageId: string,
    work: (item: OutboxItem, message: MailMessage) => Promise<T>,
  ): Promise<T> {
    const message = await repo.findMessage(ctx.orgId, messageId);
    const box = message && (await repo.findMailbox(ctx.orgId, message.mailboxId));
    if (message?.organizationId !== ctx.orgId || box?.ownerUserId !== ctx.userId)
      throw new NotFoundError();
    // The id of the item is not known yet, so the message is the key here.
    return repo.transaction(ctx.orgId, messageId, async () => {
      const [waiting] = await repo.waitingOf(ctx.orgId, [messageId]);
      if (!waiting) throw late();
      return work(waiting.item, message);
    });
  }

  /** Refuses at once what may not be sent, and says when the mail was asked for. */
  const askedNow = async (
    { to, cc, bcc }: Pick<MailMessage, "to" | "cc" | "bcc">,
    right: MailRight = NO_RIGHT,
  ) =>
    (await options.recipientGuard?.([...to, ...cc, ...bcc], ctx.orgId, {
      ...(options.requestedAt === undefined ? {} : { at: options.requestedAt }),
      writer: { userId: ctx.userId, right },
    })) ?? null;

  async function store(
    body: z.output<typeof composeMailSchema> & { mailboxId: string },
    content: MailBody | undefined,
    { requestedAt, record, right = NO_RIGHT, addressId, replyTo, draftState }: Asked,
  ): Promise<OutboxItem> {
    const outboxId = body.idempotencyKey;
    if (body.replyToMessageId && (!replyTo || replyTo.mailboxId !== body.mailboxId))
      throw new NotFoundError();
    const headers = replyTo ? replyHeaders(replyTo) : { inReplyTo: null, references: [] };
    if (replyTo && !headers.inReplyTo) {
      throw new ValidationError({
        replyToMessageId: [
          errorText("mailReplyMissingMessageId", "This message has no Message-ID to reply to."),
        ],
      });
    }
    const existing = await repo.findOutboxItem(ctx.orgId, outboxId);
    if (
      existing &&
      (existing.mailboxId !== body.mailboxId ||
        existing.organizationAddressId !== addressId ||
        existing.internalSender !== options.internalSender)
    ) {
      throw new ConflictError("This idempotency key was used for another mailbox.");
    }
    const signature = (v: unknown) => JSON.stringify(v);
    const wanted = signature({
      to: body.to,
      cc: body.cc,
      bcc: body.bcc,
      ...headers,
      subject: body.subject,
      summary: body.summary,
      bodyRef: body.bodyRef,
      scheduledAt: body.scheduledAt ? Date.parse(body.scheduledAt) : null,
      attachments: body.attachments.map((a) => [a.id, a.name, a.size, a.contentType, a.blobRef]),
    });
    let draftId = `${outboxId}-draft`;
    if (!existing)
      await options.recipientGuard?.([...body.to, ...body.cc, ...body.bcc], ctx.orgId, {
        at: requestedAt,
        hold: true,
        writer: { userId: ctx.userId, right },
      });
    if (existing) {
      const stored = await repo.findMessage(ctx.orgId, existing.messageId);
      const files = (await repo.attachments(ctx.orgId, [existing.messageId])).map((a) => [
        a.id.slice(outboxId.length + 1),
        a.name,
        a.size,
        a.contentType,
        a.blobRef,
      ]);
      const have = signature({
        to: stored?.to,
        cc: stored?.cc,
        bcc: stored?.bcc,
        inReplyTo: stored?.inReplyTo,
        references: stored?.references,
        subject: stored?.subject,
        summary: stored?.summary,
        bodyRef: stored?.bodyRef,
        scheduledAt: existing.scheduledAt ? Date.parse(existing.scheduledAt) : null,
        attachments: files,
      });
      if (have !== wanted) {
        throw new ConflictError("This idempotency key was used for different content.");
      }
      draftId = existing.messageId;
    } else {
      const domain = body.from.address.slice(body.from.address.lastIndexOf("@") + 1).toLowerCase();
      const messageIdDomain = parseDomain(domain) === domain ? domain : "crm.local";
      const draft = await repo.upsertMessage({
        organizationId: ctx.orgId,
        id: `${outboxId}-draft`,
        mailboxId: body.mailboxId,
        threadId: replyTo?.threadId ?? null,
        ...(addressId ? { organizationAddressId: addressId } : {}),
        providerMessageKey: `outbox:${outboxId}`,
        messageIdHeader: `<${createHash("sha256").update(`${ctx.orgId}:${outboxId}`).digest("hex")}@${messageIdDomain}>`,
        ...headers,
        subject: body.subject,
        from: [body.from],
        to: body.to,
        cc: body.cc,
        bcc: body.bcc,
        sentAt: null,
        receivedAt: null,
        folder: "draft",
        summary: body.summary,
        bodyRef: body.bodyRef,
      });
      for (const file of body.attachments) {
        await repo.putAttachment({
          organizationId: ctx.orgId,
          id: `${outboxId}-${file.id}`,
          messageId: draft.id,
          name: file.name,
          size: file.size,
          contentType: file.contentType,
          storage: "stored",
          blobRef: file.blobRef,
        });
      }
    }
    const item: OutboxItem = existing ?? {
      organizationId: ctx.orgId,
      id: outboxId,
      mailboxId: body.mailboxId,
      messageId: draftId,
      ...(addressId ? { organizationAddressId: addressId } : {}),
      ...(options.internalSender ? { internalSender: true } : {}),
      status: "queued",
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
      scheduledAt: body.scheduledAt,
      requestedAt,
      right,
      recordId: record?.recordId ?? null,
      ...(draftState ? { draftState } : {}),
    };
    if (!existing) await repo.putOutboxItem(item);
    // Only the modules with an Emails card list their messages.
    const listed = mailRecordModuleSchema.safeParse(record?.module.toLowerCase());
    if (!existing && record && listed.success)
      await repo.putLink({
        module: listed.data,
        recordId: record.recordId,
        organizationId: ctx.orgId,
        messageId: draftId,
        source: "manual",
        ambiguous: false,
      });
    if (!existing && content && body.bodyRef)
      await repo.putBody(ctx.orgId, body.mailboxId, body.bodyRef, withoutNul(content));
    const enqueue: EnqueueJob = {
      kind: MAIL_SEND_JOB_KIND,
      payloadVersion: MAIL_SEND_JOB_VERSION,
      payload: { outboxId },
      idempotencyKey: outboxId,
      ...(body.scheduledAt ? { runAt: Date.parse(body.scheduledAt) } : {}),
      // The attempt counter lives in the outbox; the queue must never re-run a send.
      maxAttempts: 5,
    };
    try {
      await options.queue.enqueue({ organizationId: ctx.orgId }, enqueue);
    } catch (error) {
      // No cross-store transaction in memory: compensate so no orphan "queued" item remains.
      if (!existing)
        await repo.putOutboxItem({ ...item, status: "cancelled", lastError: "enqueue_failed" });
      throw error;
    }
    return structuredClone(existing ?? item);
  }

  return {
    /** Internal mail uses the durable outbox even when there is no personal mailbox. */
    async queueSystemNotice(
      address: string,
      subject: string,
      body: string,
    ): Promise<"queued" | "queued_without_sender"> {
      const key = randomUUID();
      const message = {
        ...composeMailSchema.parse({
          idempotencyKey: key,
          mailboxId: SYSTEM_NOTICE_MAILBOX,
          from: { address: "notifications@crm.invalid", name: "CRM" },
          to: [{ address }],
          subject,
          summary: subject,
          bodyRef: key,
        }),
        mailboxId: SYSTEM_NOTICE_MAILBOX,
      };
      const requestedAt = await askedNow(message);
      await assertMayReceive(ctx, message);
      await withOrg(ctx, async (tx) => {
        await tx.execute(sql`INSERT INTO mail_mailboxes
          (organization_id, id, status, sync_window_days, folders)
          VALUES (${ctx.orgId}, ${SYSTEM_NOTICE_MAILBOX}, 'disconnected', 30, ARRAY['draft'])
          ON CONFLICT DO NOTHING`);
        await store(message, { body }, { requestedAt });
      });
      return systemNoticeTransport.sender ? "queued" : "queued_without_sender";
    },

    /**
     * Validate, write the message, its text and the outbox intent, and enqueue `mail.send`: all of it
     * or, in durable storage, none. Replay-safe by key. `content` is what `bodyRef` stands for,
     * `record` one the writer may read and the message belongs to, of any module.
     */
    async compose(
      input: ComposeMail,
      content?: MailBody,
      record?: { module: string; recordId: string },
      draftState?: string,
    ): Promise<OutboxItem> {
      const parsed = composeMailSchema.safeParse(withoutNul(input));
      if (!parsed.success) {
        throw new ValidationError(
          Object.fromEntries(
            parsed.error.issues.map((i) => [i.path.join(".") || "input", [i.message]]),
          ),
        );
      }
      const body = parsed.data;
      const recipients = [...body.to, ...body.cc, ...body.bcc];
      if (recipients.length === 0) throw invalid("to", "Add at least one recipient.");
      if (recipients.length > MAX_OUTBOUND_RECIPIENTS) {
        throw invalid("to", "Too many recipients.", "limit");
      }
      let total = 0;
      for (const file of body.attachments) {
        try {
          resolveAllowedType({ fileName: file.name, mediaType: file.contentType });
        } catch {
          throw invalid("attachments", "This attachment type is not allowed.");
        }
        total += file.size;
      }
      if (
        total > MAX_OUTBOUND_ATTACHMENT_BYTES ||
        body.attachments.some((f) => f.size > MAX_INBOUND_ATTACHMENT_BYTES)
      ) {
        throw invalid("attachments", "Attachments exceed the 20 MB limit.", "limit");
      }
      const right: MailRight = options.internalSender
        ? { ...NO_RIGHT, ...options.right }
        : { kind: "email", module: record?.module ?? null, ...options.right };
      const requestedAt = await askedNow(body, right);
      await assertMayReceive(ctx, body);
      return repo.transaction(ctx.orgId, mailboxOwnerKey(ctx.userId), async () => {
        const policy = options.internalSender
          ? undefined
          : await mailSenderPolicy(repo, ctx.orgId, ctx.userId);
        const replyTo = body.replyToMessageId
          ? await ownedReplyMessage(repo, ctx, body.replyToMessageId)
          : undefined;
        if (body.replyToMessageId && !replyTo) throw new NotFoundError();
        let mailboxId = body.mailboxId;
        if (!mailboxId && replyTo && policy?.canChoose) {
          mailboxId = await replySenderId(repo, ctx, replyTo);
        }
        const selected = mailboxId === undefined ? undefined : organizationAddressId(mailboxId);
        if (options.internalSender && selected) throw new NotFoundError();
        const failure = policy && senderPolicyFailure(policy, selected);
        if (failure) throw senderPolicyError(failure);
        const addressId = selected === undefined ? (policy?.defaultAddressId ?? null) : selected;
        if (addressId !== null) {
          const [sender] =
            (await repo.organizationMailSenders?.(ctx.orgId, ctx.userId, addressId, true)) ?? [];
          if (!sender) {
            if (policy?.defaultAddressId === addressId)
              throw senderPolicyError("default_sender_unavailable");
            throw new NotFoundError();
          }
          const [existing] = await repo.mailboxesOf(ctx.orgId, ctx.userId);
          const writer =
            existing ??
            (await repo.createMailbox({
              organizationId: ctx.orgId,
              id: randomUUID(),
              ownerUserId: ctx.userId,
              provider: "google",
              status: "disconnected",
              credentialRef: null,
              lastSyncAt: null,
              lastError: null,
            }));
          mailboxId = writer.id;
          body.from = {
            address: sender.address,
            name: mailSenderName(sender.displayName) ?? "CRM",
          };
        } else {
          const box =
            mailboxId === undefined
              ? await connectedMailbox(repo, ctx.orgId, ctx.userId)
              : await ownConnectedMailbox(mailboxId);
          if (!box)
            throw new AppError(
              "mail_not_connected",
              "The message was not sent: no mail account is connected.",
            );
          mailboxId = box.id;
          const identity = await repo.personalMailIdentity?.(ctx.orgId, box.ownerUserId);
          if (repo.personalMailIdentity && !identity) throw new NotFoundError();
          const address = box.address ?? identity?.email ?? body.from.address;
          const name = identity
            ? (mailSenderName(identity.name) ?? "CRM")
            : mailSenderName(body.from.name);
          body.from = { address, ...(name ? { name } : {}) };
        }
        return repo.transaction(ctx.orgId, body.idempotencyKey, () =>
          store({ ...body, mailboxId }, content, {
            requestedAt,
            record,
            right,
            addressId: addressId ?? undefined,
            replyTo,
            draftState,
          }),
        );
      });
    },

    async composeAutomation(
      input: ComposeMail,
      record: { module: string; id: string },
      templateId: string | null | undefined,
    ): Promise<boolean> {
      const about = { module: record.module, recordId: record.id };
      if (!options.renderAutomationTemplate) {
        await this.compose(input, undefined, about);
        return true;
      }
      const rendered = await options.renderAutomationTemplate(ctx, record, templateId);
      if (!rendered) return false;
      const { subject, body, bodyHtml, attachments } = rendered;
      await this.compose(
        {
          ...input,
          subject: subject.slice(0, 998),
          summary: body.slice(0, 2000),
          bodyRef: input.idempotencyKey,
          attachments,
        },
        { body, bodyHtml, templateId: rendered.templateId },
        about,
      );
      return true;
    },

    /** Another time for a message that waits. The job for the old time finds it is not due yet. */
    async reschedule(messageId: string, scheduledAt: string): Promise<OutboxItem> {
      const at = Date.parse(scheduledAt);
      if (!(at > now().getTime()))
        throw new ValidationError({
          scheduledAt: [errorText("mailTimePassed", "Choose a time in the future.")],
        });
      return own(messageId, async (item, message) => {
        // Asked for anew by its writer, under the permission of now.
        const requestedAt =
          (await options.recipientGuard?.(
            [...message.to, ...message.cc, ...message.bcc],
            ctx.orgId,
            {
              hold: true,
              writer: { userId: ctx.userId, right: item.right ?? ORDINARY_RIGHT },
            },
          )) ?? null;
        const moved = await repo.moveOutboxItem(
          ctx.orgId,
          item.id,
          ["queued"],
          { status: "queued", scheduledAt: new Date(at).toISOString(), requestedAt },
          item.scheduledAt,
        );
        if (!moved) throw late();
        await options.queue.enqueue({ organizationId: ctx.orgId }, sendAgain(item.id, at));
        return moved;
      });
    },

    /**
     * Takes back a message that has certainly not been sent. `keep` stores it elsewhere, in the
     * same transaction: a message is never lost by this.
     */
    withdraw<T>(messageId: string, keep: (message: MailMessage) => Promise<T>): Promise<T> {
      return own(messageId, async (item, message) => {
        if (item.lastError === DELIVERY_UNKNOWN) throw late();
        const moved = await repo.moveOutboxItem(
          ctx.orgId,
          item.id,
          ["queued", "failed", "cancelled"],
          { status: "cancelled", lastError: "withdrawn" },
          item.scheduledAt,
        );
        if (!moved) throw late();
        const kept = await keep(message);
        for (const link of await repo.links(ctx.orgId, [messageId]))
          await repo.removeLink(ctx.orgId, messageId, link.module, link.recordId);
        return kept;
      });
    },

    /** Notify Email (CSV-09): one system mail through the importing user's own mailbox. */
    async enqueueImportNotification(input: {
      job: ImportJob;
      recipient: { address: string; name?: string };
      historyUrl: string;
    }) {
      if (input.job.createdBy.id !== ctx.userId) throw new NotFoundError();
      const box = await connectedMailbox(repo, ctx.orgId, ctx.userId);
      // Q6 (system sender) is deferred: without a connected mailbox nothing is sent.
      if (!box) return { status: "skipped" as const, reason: "no_connected_mailbox" };
      if (input.job.status === "undone") return { status: "skipped" as const, reason: "undone" };
      const mail = buildImportNotifyEmail(input.job, input.recipient, {
        historyUrl: input.historyUrl,
      });
      const item = await createMailOutbox(ctx, { ...options, internalSender: true }).compose({
        idempotencyKey: `import-notify-${input.job.id}`
          .replace(/[^A-Za-z0-9_-]/g, "_")
          .slice(0, 128),
        mailboxId: box.id,
        from: {
          address: input.recipient.address,
          ...(input.recipient.name ? { name: input.recipient.name } : {}),
        },
        to: mail.to,
        subject: mail.subject,
        summary: mail.text.slice(0, 2000),
        bodyRef: null,
      });
      return { status: "queued" as const, outbox: item };
    },
  };
}

/** Structurally compatible with the worker's JobHandler. */
export function createMailSendHandler(options: OutboxOptions) {
  type Ctx = {
    organizationId: string;
    job: Job;
    fence: JobFence;
    signal: AbortSignal;
    checkpoint(): Promise<void>;
  };
  const repo = options.repository;
  const now = () => (options.now ?? (() => new Date()))();

  async function load(c: Ctx) {
    // Tenant always comes from the job row, never from the payload.
    const item = await repo.findOutboxItem(c.organizationId, c.job.payload.outboxId ?? "");
    if (!item) return undefined;
    if (item.mailboxId === SYSTEM_NOTICE_MAILBOX) {
      const { sender } = systemNoticeTransport;
      if (sender) return { item, sender, ownerUserId: null };
      await move(c, item.id, ["queued"], "failed", "not_connected");
      return undefined;
    }
    const box = await repo.findMailbox(c.organizationId, item.mailboxId);
    return (
      box && {
        item,
        sender:
          item.organizationAddressId || box.status === "connected" ? options.sender : undefined,
        ownerUserId: box.ownerUserId,
      }
    );
  }
  const move = (
    c: Pick<Ctx, "organizationId">,
    id: string,
    from: readonly OutboxState[],
    status: OutboxItem["status"],
    lastError: string | null,
  ) => repo.moveOutboxItem(c.organizationId, id, from, { status, lastError });
  const hold = (c: Pick<Ctx, "organizationId">, id: string) =>
    move(c, id, ["sending"], "failed", DELIVERY_UNKNOWN);

  /** The provider has it: the item, the Sent copy, its files and its records in one piece. */
  async function settleSent(
    c: Ctx,
    item: OutboxItem,
    draft: MailMessage,
    delivery: Extract<MailSendResult, { status: "accepted" }>,
  ) {
    const sent = await repo.transaction(c.organizationId, item.id, async () => {
      // Another worker may have taken this one for dead meanwhile. It is gone if it was erased.
      if (!(await move(c, item.id, ["sending", "unknown"], "sent", null))) return null;
      const { senderAddress, providerThreadKey } = delivery;
      const threadId =
        draft.threadId ??
        (providerThreadKey
          ? `${draft.mailboxId}:${providerThreadKey}`
          : item.organizationAddressId
            ? `${draft.mailboxId}:headers:${item.id}`
            : null);
      if (threadId && !draft.threadId) {
        await repo.putThread({
          organizationId: c.organizationId,
          mailboxId: draft.mailboxId,
          id: threadId,
          providerThreadKey: providerThreadKey ?? null,
          source: providerThreadKey ? "provider" : "headers",
        });
      }
      const copy = await repo.upsertMessage({
        ...draft,
        id: `${item.id}-sent`,
        threadId,
        providerMessageKey: delivery.providerMessageId,
        from: delivery.sender
          ? [delivery.sender]
          : senderAddress
            ? draft.from.map((from, index) =>
                index === 0 ? { ...from, address: senderAddress } : from,
              )
            : draft.from,
        sentAt: now().toISOString(),
        receivedAt: null,
        folder: "sent",
      });
      // Q8: a sent copy is private, unless its writer had shared the message while it waited.
      if (draft.sharedByOwner) await repo.setShared(c.organizationId, copy.id, true);
      for (const a of await repo.attachments(c.organizationId, [draft.id]))
        await repo.putAttachment({ ...a, id: `${a.id}-sent`, messageId: copy.id });
      const links = await repo.links(c.organizationId, [draft.id]);
      for (const link of links) {
        await repo.putLink({ ...link, messageId: copy.id });
        await repo.removeLink(c.organizationId, draft.id, link.module, link.recordId);
      }
      if (options.onSent)
        await options
          .onSent(copy, links)
          .catch((error: unknown) => console.error("Sent mail observer failed", error));
      return copy;
    });
    return sent;
  }

  return {
    kind: MAIL_SEND_JOB_KIND,
    version: MAIL_SEND_JOB_VERSION,
    async isCurrent(c: Ctx): Promise<boolean> {
      const row = await load(c);
      if (!row) return false;
      if (row.sender) return true;
      await move(c, row.item.id, ["queued"], "cancelled", MAILBOX_DISCONNECTED);
      return false;
    },
    async run(c: Ctx): Promise<void> {
      const row = await load(c);
      const draft = row && (await repo.findMessage(c.organizationId, row.item.messageId));
      if (!draft) throw new JobExecutionError({ code: "resource_missing", retryable: false });
      const { item, sender, ownerUserId } = row;
      if (item.status === "sent" || item.status === "cancelled") return;
      if (
        item.status === "sending" ||
        (item.status === "failed" && item.lastError === DELIVERY_UNKNOWN)
      ) {
        // Previous attempt may have reached the provider: hold, never resend.
        await hold(c, item.id);
        throw new JobExecutionError({ code: "delivery_unknown", retryable: false });
      }
      if (item.status === "failed") {
        throw new JobExecutionError({ code: "permanent", retryable: false });
      }
      if (!sender) {
        await move(c, item.id, ["queued"], "cancelled", MAILBOX_DISCONNECTED);
        return;
      }
      const due = item.scheduledAt === null ? 0 : Date.parse(item.scheduledAt);
      if (due > now().getTime()) {
        // It was given another time, or the clock of this process is behind.
        await options.queue.enqueue(
          { organizationId: c.organizationId },
          sendAgain(item.id, due, afterJob(item.id, c.job)),
        );
        return;
      }
      const asked: MailAsked = {
        at: item.requestedAt ?? null,
        ...(ownerUserId
          ? { writer: { userId: ownerUserId, right: item.right ?? ORDINARY_RIGHT } }
          : {}),
      };
      const permitted = async <T>(hold: boolean, work: () => Promise<T>): Promise<T> => {
        try {
          await options.recipientGuard?.(
            [...draft.to, ...draft.cc, ...draft.bcc],
            c.organizationId,
            { ...asked, hold },
          );
        } catch (error) {
          // Without a refusal the setting could not be read: the message waits for another try.
          throw mailSendingRefusal(error)
            ? error
            : new JobExecutionError({ code: "transient", retryable: true }, error);
        }
        return work();
      };
      const refused = async (error: unknown): Promise<never> => {
        const refusal = mailSendingRefusal(error);
        if (!refusal) throw error;
        await move(c, item.id, ["queued"], "failed", refusal);
        throw new JobExecutionError({ code: "permanent", retryable: false });
      };
      await permitted(false, async () => {}).catch(refused);
      // The consent of a person can end between writing and sending.
      try {
        await assertMayReceive({ orgId: c.organizationId }, draft);
      } catch (error) {
        if (!isRestricted(error)) throw error;
        const reason = isOptedOut(error) ? OPTED_OUT : PROCESSING_STOPPED;
        await move(c, item.id, ["queued"], "failed", reason);
        throw new JobExecutionError({ code: "permanent", retryable: false });
      }
      if (ownerUserId && !item.internalSender) {
        const policy = await mailSenderPolicy(repo, c.organizationId, ownerUserId);
        const reason = senderPolicyFailure(policy, item.organizationAddressId ?? null, true);
        if (reason) {
          await move(c, item.id, ["queued"], "failed", reason);
          throw new JobExecutionError({ code: "permanent", retryable: false });
        }
      }
      const attachments = (await repo.attachments(c.organizationId, [draft.id])).flatMap(
        ({ id, name, size, contentType, blobRef }) =>
          blobRef === null ? [] : [{ id, name, size, contentType, blobRef }],
      );
      const request: MailSendRequest = {
        organizationId: c.organizationId,
        mailboxId: item.mailboxId,
        idempotencyKey: item.id,
        ...(item.organizationAddressId
          ? { organizationAddressId: item.organizationAddressId }
          : {}),
        ...(item.internalSender ? { internalSender: true } : {}),
        asked,
        messageId: draft.id,
        message: {
          subject: draft.subject,
          from: draft.from,
          to: draft.to,
          cc: draft.cc,
          bcc: draft.bcc,
          summary: draft.summary,
          bodyRef: draft.bodyRef,
          ...(draft.messageIdHeader ? { messageIdHeader: draft.messageIdHeader } : {}),
          ...(draft.inReplyTo ? { inReplyTo: draft.inReplyTo, references: draft.references } : {}),
          ...(draft.threadId ? { threadId: draft.threadId } : {}),
        },
        attachments,
      };
      const prepared = await sender.prepare?.(request, c.signal).catch(
        (cause: unknown): MailRejected => ({
          status: "rejected",
          reason: "not_sent",
          retryable: true,
          cause,
        }),
      );
      if (prepared?.status === "rejected") {
        // Still waiting: a job that is out of attempts says so in `onFailed`.
        if (!prepared.retryable) await move(c, item.id, ["queued"], "failed", codeOf(prepared));
        throw failureOf(prepared);
      }
      await c.checkpoint();
      // Persist `sending` BEFORE the effect so a crash leaves evidence of a possible send. Of two
      // workers with the same item only one gets it, and none once it was given another time.
      // The permission is held meanwhile: a change of it comes before this or finds it `sending`.
      const sending = await repo
        .transaction(c.organizationId, randomUUID(), () =>
          permitted(true, () =>
            repo.moveOutboxItem(
              c.organizationId,
              item.id,
              ["queued"],
              {
                status: "sending",
                attempts: item.attempts + 1,
                lastError: null,
                ...(prepared?.deliveryMailbox
                  ? {
                      deliveryMailboxId: prepared.deliveryMailbox.id,
                      deliveryMailboxAddress: prepared.deliveryMailbox.address,
                    }
                  : {}),
              },
              item.scheduledAt,
            ),
          ),
        )
        .catch(refused);
      if (!sending) return;
      let result: Awaited<ReturnType<MailSender["send"]>>;
      try {
        result = await (prepared ? prepared.send() : sender.send(request, c.signal));
      } catch {
        result = { status: "unknown" };
      }
      if (result.status === "rejected") {
        const reason = codeOf(result);
        // A database failure uses up no attempt, so its job always comes back.
        const again =
          result.retryable &&
          (isDatabaseFailure(result.cause) || c.job.attempts < c.job.maxAttempts);
        // An item that was held meanwhile has no job left that would try again.
        (await move(c, item.id, ["sending"], again ? "queued" : "failed", reason)) ??
          (await move(c, item.id, ["unknown"], "failed", reason));
        throw failureOf(result);
      }
      if (result.status !== "accepted" || !result.providerMessageId) {
        await hold(c, item.id);
        throw new JobExecutionError({ code: "delivery_unknown", retryable: false });
      }
      const sent = await settleSent(c, item, draft, result);
      if (!sent || !ownerUserId) return;
      await createMailService(
        {
          orgId: c.organizationId,
          userId: ownerUserId,
          orgSlug: "",
          orgName: "",
          role: "member",
        } as OrgContext,
        options,
      ).linkParticipants(sent.id);
    },
    /**
     * The queue has given the job up, mostly because its process died. If the provider may have been
     * called the item is held; if certainly not, it gets a new job and is sent after all.
     */
    async onFailed(job: Job): Promise<void> {
      const id = job.payload.outboxId ?? "";
      if (await hold(job, id)) return;
      if (job.lastErrorCode !== "delivery_unknown" && job.lastErrorCode !== "lease_expired") {
        await move(job, id, ["queued"], "failed", "not_sent");
        return;
      }
      const item = await repo.findOutboxItem(job.organizationId, id);
      if (item?.status !== "queued") return;
      await options.queue.enqueue(
        { organizationId: job.organizationId },
        sendAgain(id, undefined, afterJob(id, job)),
      );
    },
  };
}
