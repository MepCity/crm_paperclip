import { createHash } from "node:crypto";
import { assertNotSandbox, type OrgContext } from "@crm/core";
import {
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "@crm/core/errors";
import { emailBodySchema } from "@crm/core/mail";
import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { severalRecipients, usesUnsubscribe } from "@crm/core/mail/merge";
import {
  composeMailSchema,
  createMailOutbox,
  MAX_OUTBOUND_RECIPIENTS,
} from "@crm/core/mail/outbox";
import { parseRecipientList } from "@crm/core/mail/recipient-list";
import { organizationAddressId, organizationSenderId } from "@crm/core/mail/sender-name";
import { mailSenderPolicy } from "@crm/core/mail/sender-policy";
import { createMailService } from "@crm/core/mail/service";
import { mailRecordModuleSchema } from "@crm/core/mail/types";
import type { ModuleApiName } from "@crm/core/records";
import { z } from "zod";
import { getRecordService } from "@/lib/records";
import { getDraftStore } from "./drafts";
import { mailProvider } from "./provider";
import { isMailRecordName, mailReadSource, recordModules } from "./service";
import { mailStates } from "./state";

const MAX_BODY_BYTES = 1024 * 1024;
const recipients = z.union([z.string(), composeMailSchema.shape.to]);
const composeRequest = composeMailSchema.omit({ bodyRef: true }).extend({
  from: z.unknown().optional(),
  replyToId: z.string().min(1).max(256).optional(),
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
  const { record, ...input } = parseInput(aboutRequest, request);
  if (record)
    await getRecordService(ctx).locking.assertAllowed(
      record.module as ModuleApiName,
      record.id,
      "send_email",
    );
  // Nothing leaves a sandbox, whatever mailbox somebody has in it.
  if (ctx.sandboxOf) await assertNotSandbox(ctx.orgId);
  const source = await mailWriteSource.create(ctx);
  const target = record &&
    isMailRecordName(record.module) && {
      module: recordModules[record.module],
      recordId: record.id,
    };
  const about =
    target && (await source.canReadRecord(ctx, target.module, target.recordId))
      ? target
      : undefined;
  const parsed = parseInput(composeRequest, input);
  if (parsed.mailboxId && organizationAddressId(parsed.mailboxId) === null)
    await ownMailbox(ctx, source, parsed.mailboxId);
  const replyTo = parsed.replyToId
    ? await createMailService(ctx, source).getMessage(parsed.replyToId)
    : undefined;
  if (replyTo) {
    await ownMailbox(ctx, source, replyTo.mailboxId);
    if (replyTo.folder === "draft") throw new NotFoundError();
  }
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
  const { body, bodyHtml: design, separately, replyToId: _, ...fields } = parsed;
  const bodyHtml = design && sanitizeEmailHtml(design);
  let replySenderId: string | undefined;
  if (
    replyTo &&
    !parsed.mailboxId &&
    (await mailSenderPolicy(source.repository, ctx.orgId, ctx.userId)).canChoose
  ) {
    const remembered =
      replyTo.threadId && source.repository.replyOrganizationSender
        ? await source.repository.replyOrganizationSender(
            ctx.orgId,
            replyTo.mailboxId,
            replyTo.threadId,
          )
        : replyTo.organizationAddressId;
    if (remembered) {
      const [sender] =
        (await source.repository.organizationMailSenders?.(ctx.orgId, ctx.userId, remembered)) ??
        [];
      if (sender) replySenderId = organizationSenderId(sender.id);
    } else {
      const personal = await source.repository.findMailbox(ctx.orgId, replyTo.mailboxId);
      if (personal?.status === "connected") replySenderId = personal.id;
    }
  }
  const compose = {
    ...fields,
    ...(replySenderId ? { mailboxId: replySenderId } : {}),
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
  const outbox = createMailOutbox(ctx, { ...source, ...mailProvider });
  const write = (message: typeof compose) =>
    outbox.compose(
      { ...message, bodyRef },
      { body, ...(bodyHtml ? { bodyHtml } : {}) },
      about,
      replyTo,
    );
  const each = separately
    ? [...new Map(people.map((person) => [person.address, person])).values()]
    : [];
  if (each.length > MAX_OUTBOUND_RECIPIENTS)
    throw new ValidationError({ to: ["Too many recipients."] }, "Too many recipients.", "limit");
  const item =
    each.length > 1
      ? // All of them or none.
        await source.repository.transaction(
          ctx.orgId,
          `${compose.idempotencyKey}:each`,
          async () => {
            const items = [];
            for (const person of each) {
              const idempotencyKey = createHash("sha256")
                .update(`${compose.idempotencyKey}:${person.address}`)
                .digest("hex");
              items.push(
                await write({ ...compose, idempotencyKey, to: [person], cc: [], bcc: [] }),
              );
            }
            return items[0] as (typeof items)[number];
          },
        )
      : await write(compose);
  return { data: { id: item.messageId, status: item.status, scheduledAt: item.scheduledAt } };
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
  const outbox = createMailOutbox(ctx, { ...(await mailWriteSource.create(ctx)), ...mailProvider });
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
