import { createHash } from "node:crypto";
import { assertNotSandbox, type OrgContext } from "@crm/core";
import {
  AppError,
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "@crm/core/errors";
import { emailBodySchema } from "@crm/core/mail";
import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { withoutMailFont } from "@crm/core/mail/mail-font";
import { severalRecipients, usesUnsubscribe } from "@crm/core/mail/merge";
import {
  composeMailSchema,
  createMailOutbox,
  MAX_OUTBOUND_RECIPIENTS,
} from "@crm/core/mail/outbox";
import { parseRecipientList } from "@crm/core/mail/recipient-list";
import { organizationAddressId, organizationSenderId } from "@crm/core/mail/sender-name";
import { senderPolicyError } from "@crm/core/mail/sender-policy";
import { createMailService } from "@crm/core/mail/service";
import {
  DELIVERY_UNKNOWN,
  type MailRepository,
  mailRecordModuleSchema,
  type OutboxItem,
} from "@crm/core/mail/types";
import type { ModuleApiName } from "@crm/core/records";
import { z } from "zod";
import { getRecordService } from "@/lib/records";
import { getDraftStore } from "./drafts";
import { composeSenders } from "./mailboxes";
import { assertMaySendMail } from "./permission";
import { mailProvider } from "./provider";
import { assertMailSendingOpen } from "./sending";
import { mailReadSource } from "./service";
import { mailStates } from "./state";

const MAX_BODY_BYTES = 1024 * 1024;
const recipients = z.union([z.string(), composeMailSchema.shape.to]);
const composeRequest = composeMailSchema.omit({ bodyRef: true }).extend({
  from: z.unknown().optional(),
  body: z.string().refine((value) => Buffer.byteLength(value, "utf8") <= MAX_BODY_BYTES, {
    message: "The body exceeds the 1 MB limit.",
  }),
  /** The same message with its design; `body` is its text. */
  bodyHtml: emailBodySchema.optional(),
  /** One message to each recipient instead of one to all of them. */
  separately: z.boolean().default(false),
  to: recipients.default([]),
  cc: recipients.default([]),
  bcc: recipients.default([]),
});
const sharingRequest = z.object({ shared: z.boolean() }).strict();
const linkRequest = z
  .object({ module: mailRecordModuleSchema, recordId: z.string().min(1).max(256) })
  .strict();

const marksRequest = z
  .strictObject({
    ids: z.array(z.string().min(1).max(256)).min(1).max(500),
    unread: z.boolean().optional(),
    starred: z.boolean().optional(),
  })
  .refine(({ unread, starred }) => unread !== undefined || starred !== undefined);
const scheduleRequest = z.strictObject({
  scheduledAt: composeMailSchema.shape.scheduledAt.unwrap().unwrap(),
});

/** The record a message is written on, sent along with it. */
const aboutRequest = z.looseObject({
  record: z
    .strictObject({ module: z.string().min(1).max(100), id: z.string().min(1).max(256) })
    .nullish(),
  /** The permission the writer saw when they clicked (`permission` of `mail/mailboxes`). */
  permission: z.iso
    .datetime({ offset: true })
    .max(40)
    // A year the database does not know.
    .refine((at) => !at.startsWith("0000"))
    .nullable()
    .catch(null),
  /** The draft it is sent from; one in the same state is not sent twice (`sendDraft`). */
  draft: z
    .strictObject({
      id: z.uuid(),
      /** The person chose the sender; otherwise the window took the one it was given. */
      senderChosen: z.boolean(),
    })
    .optional(),
});

export const mailWriteSource = {
  async create(ctx: OrgContext) {
    return { ...(await mailStates.open(ctx)), ...(await mailReadSource.create(ctx)) };
  },
};

export async function readMailJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ValidationError({ input: ["A valid JSON body is required."] });
  }
}

async function ownMailbox(
  ctx: OrgContext,
  source: Awaited<ReturnType<typeof mailWriteSource.create>>,
  mailboxId: string,
) {
  const box = await source.repository.findMailbox(ctx.orgId, mailboxId);
  if (box?.organizationId !== ctx.orgId) throw new NotFoundError();
  if (box.ownerUserId !== ctx.userId) throw new ForbiddenError();
}

export async function composeMail(ctx: OrgContext, request: unknown) {
  const { record, permission, draft, ...input } = parseInput(aboutRequest, request);
  await assertMaySendMail(ctx, record?.module);
  if (record)
    await getRecordService(ctx).locking.assertAllowed(
      record.module as ModuleApiName,
      record.id,
      "send_email",
    );
  // Nothing leaves a sandbox, whatever mailbox somebody has in it.
  if (ctx.sandboxOf) await assertNotSandbox(ctx.orgId);
  // Said before anything about the account or the fields.
  const requestedAt = await assertMailSendingOpen(ctx.orgId, permission);
  const source = await mailWriteSource.create(ctx);
  const about =
    record && (await source.canReadRecord(ctx, record.module, record.id))
      ? { module: record.module, recordId: record.id }
      : undefined;
  // Without an account nothing can be sent, which is said before anything about the fields.
  if (!("mailboxId" in input)) {
    const { data, policy } = await composeSenders(ctx);
    if (policy.defaultUnavailable) throw senderPolicyError("default_sender_unavailable");
    if (!data.length)
      throw new AppError(
        "mail_not_connected",
        "The message was not sent: no mail account is connected.",
      );
  }
  const parsed = parseInput(composeRequest, input);
  if (parsed.mailboxId && organizationAddressId(parsed.mailboxId) === null)
    await ownMailbox(ctx, source, parsed.mailboxId);
  // Only the server names a file of a template, after it checked that the writer may use it.
  if (parsed.attachments.some(({ blobRef }) => blobRef.startsWith("template:")))
    throw new ValidationError({ attachments: ["This file is no longer there."] });
  const normalize = (field: "to" | "cc" | "bcc") => {
    const value = parsed[field];
    if (typeof value === "string") {
      const result = parseRecipientList(value);
      if (result.invalid.length)
        throw new ValidationError({
          [field]: [errorText("invalidRecipient", "Invalid recipient.")],
        });
      return result.recipients;
    }
    return value.map((recipient) => {
      const result = parseRecipientList(recipient.address);
      const normalized = result.recipients[0];
      if (result.invalid.length || result.recipients.length !== 1 || !normalized)
        throw new ValidationError({
          [field]: [errorText("invalidRecipient", "Invalid recipient.")],
        });
      return { ...recipient, address: normalized.address };
    });
  };
  const { body, bodyHtml: design, separately, ...fields } = parsed;
  const bodyHtml = design && sanitizeEmailHtml(design);
  const compose = {
    ...fields,
    from: { address: "notifications@crm.invalid" },
    to: normalize("to"),
    cc: normalize("cc"),
    bcc: normalize("bcc"),
  };
  const people = [...compose.to, ...compose.cc, ...compose.bcc];
  // Whoever of them used the link would opt somebody else out (ADR 0051).
  if (!separately && severalRecipients(people) && usesUnsubscribe(`${body}\n${bodyHtml ?? ""}`))
    throw new ValidationError({
      body: [
        errorText(
          "unsubscribeSeveral",
          "An unsubscribe link belongs to one person. Remove it or send one message to each recipient.",
        ),
      ],
    });
  // Names the content, so a replay of the same request is recognized as the same message.
  const bodyRef = createHash("sha256")
    .update(bodyHtml ? `${body}\n${bodyHtml}` : body)
    .digest("hex");
  const outbox = createMailOutbox(ctx, {
    ...source,
    ...mailProvider,
    requestedAt,
    right: { kind: "email", module: record?.module ?? null },
  });
  const draftState =
    draft &&
    stateOf([
      ...[ctx.userId, draft.id, compose.to, compose.cc, compose.bcc, compose.subject],
      // The font is put around the text by the window, not by the person.
      design ? sanitizeEmailHtml(withoutMailFont(design)) : body,
      compose.replyToMessageId ?? null,
      compose.scheduledAt && Date.parse(compose.scheduledAt),
      ...[separately, compose.attachments.map(({ id }) => id).sort()],
    ]);
  const write = (message: typeof compose) =>
    outbox.compose(
      { ...message, bodyRef },
      { body, ...(bodyHtml ? { bodyHtml } : {}) },
      about,
      draftState,
    );
  const each = separately
    ? [...new Map(people.map((person) => [person.address, person])).values()]
    : [];
  if (each.length > MAX_OUTBOUND_RECIPIENTS)
    throw new ValidationError({ to: ["Too many recipients."] }, "Too many recipients.", "limit");
  const send = async () =>
    each.length > 1
      ? // All of them or none.
        await source.repository.transaction(
          ctx.orgId,
          `${compose.idempotencyKey}:each`,
          async () => {
            const messages = each.map((person) => ({
              ...compose,
              idempotencyKey: createHash("sha256")
                .update(`${compose.idempotencyKey}:${person.address}`)
                .digest("hex"),
              ...{ to: [person], cc: [], bcc: [] },
            }));
            const known: OutboxItem[] = [];
            for (const { idempotencyKey } of messages) {
              const item = await source.repository.findOutboxItem(ctx.orgId, idempotencyKey);
              if (item) known.push(item);
            }
            // An answer that is an error leaves nothing new behind.
            if (known.length) assertAccepted(known);
            if (known.length && known.length < messages.length)
              throw new ConflictError("This idempotency key was used for other recipients.");
            const items: OutboxItem[] = [];
            for (const message of messages) items.push(await write(message));
            return items;
          },
        )
      : [await write(compose)];
  const items = draftState
    ? await sendDraft(
        source.repository,
        ctx.orgId,
        draftState,
        draft.senderChosen ? compose.mailboxId : undefined,
        send,
      )
    : await send();
  assertAccepted(items);
  const item = items[0] as (typeof items)[number];
  return { data: { id: item.messageId, status: item.status, scheduledAt: item.scheduledAt } };
}

const stateOf = (parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

const senderOf = ({ organizationAddressId: id, mailboxId }: OutboxItem) =>
  id ? organizationSenderId(id) : mailboxId;
const isOver = ({ status, lastError }: OutboxItem) =>
  (status === "failed" || status === "cancelled") && lastError !== DELIVERY_UNKNOWN;

/**
 * A draft in one state leaves once, from however many windows and whatever became of their answers:
 * whoever is first sends it and everybody after that gets the same message. The state is what a
 * person decides about it. A sender counts only when they chose it (`sender`), because another
 * default is no decision of theirs. What certainly did not leave is sent anew.
 */
const sendDraft = (
  repository: MailRepository,
  orgId: string,
  state: string,
  sender: string | undefined,
  send: () => Promise<OutboxItem[]>,
) =>
  repository.transaction(orgId, `draft:${state}`, async () => {
    const sent = (await repository.outboxOfDraft(orgId, state)).filter(
      (item) => !sender || senderOf(item) === sender,
    );
    const taken = sent.find((item) => !isOver(item));
    if (taken) return sent.filter((item) => senderOf(item) === senderOf(taken));
    if (sent.length)
      await repository.forgetDraftOf(
        orgId,
        sent.map(({ id }) => id),
      );
    return send();
  });

/**
 * A repeated request finds the message of the first one. When that one failed since, the writer
 * must hear it: the message has not left, and a new attempt needs a key of its own.
 */
function assertAccepted(items: readonly OutboxItem[]): void {
  const failed = items.filter(({ status }) => status === "failed" || status === "cancelled");
  if (!failed.length) return;
  if (failed.length < items.length || failed.some((item) => item.lastError === DELIVERY_UNKNOWN))
    throw new AppError(
      "mail_delivery_unknown",
      errorText(
        "mailDeliveryUnknown",
        "This message may have been sent already. Look in Sent and Scheduled before you send it again.",
      ),
    );
  throw new AppError(
    "mail_not_sent",
    errorText("mailNotSent", "This message was not sent. Send it again if you still want to."),
  );
}

/** Read, unread and starred, for a whole conversation at once. */
export async function markMail(ctx: OrgContext, input: unknown) {
  const { ids, ...marks } = parseInput(marksRequest, input);
  await createMailService(ctx, await mailReadSource.create(ctx)).setMarks(ids, marks);
  return { data: { ids, ...marks } };
}

/** Another time for a message that waits to be sent. */
export async function rescheduleMail(ctx: OrgContext, messageId: string, input: unknown) {
  const { scheduledAt } = parseInput(scheduleRequest, input);
  const source = await mailWriteSource.create(ctx);
  // The outbox knows the record it was written on, and asks for the right there.
  const outbox = createMailOutbox(ctx, { ...source, ...mailProvider });
  const item = await outbox.reschedule(messageId, scheduledAt);
  return { data: { id: messageId, scheduledAt: item.scheduledAt } };
}

/** Takes a message back before it is sent; it becomes a draft again. */
export async function withdrawMail(ctx: OrgContext, messageId: string) {
  const outbox = createMailOutbox(ctx, { ...(await mailWriteSource.create(ctx)), ...mailProvider });
  const draftId = await outbox.withdraw(messageId, (message) =>
    getDraftStore(ctx).restore(message),
  );
  return { data: { draftId } };
}

export async function mutateMail(
  ctx: OrgContext,
  messageId: string,
  action: "sharing" | "link" | "unlink",
  input: unknown,
) {
  const body =
    action === "sharing" ? parseInput(sharingRequest, input) : parseInput(linkRequest, input);
  const source = await mailWriteSource.create(ctx);
  const message = await source.repository.findMessage(ctx.orgId, messageId);
  if (message?.organizationId !== ctx.orgId) throw new NotFoundError();
  await ownMailbox(ctx, source, message.mailboxId);
  const service = createMailService(ctx, source);
  if ("shared" in body) {
    await service.setShared(messageId, body.shared);
    return { data: { id: messageId, shared: body.shared } };
  }
  // Unlink, like link, must re-check current record visibility before changing associations.
  if (!(await source.canReadRecord(ctx, body.module, body.recordId))) throw new NotFoundError();
  if (action === "link") await service.linkRecord(messageId, body.module, body.recordId);
  else await service.unlinkRecord(messageId, body.module, body.recordId);
  return {
    data: {
      id: messageId,
      module: body.module,
      recordId: body.recordId,
      linked: action === "link",
    },
  };
}
