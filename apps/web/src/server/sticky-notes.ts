import { getDb, memberContext, type OrgContext } from "@crm/core";
import { defaultLanguage } from "@crm/core/default-language";
import { isAppError } from "@crm/core/errors";
import { connectedMailbox, createMailOutbox } from "@crm/core/mail/outbox";
import { type MailSendingRefusal, mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { StickyNotes } from "@crm/core/sticky-notes";
import { eq, schema } from "@crm/db";
import { translator } from "@/i18n/catalogs";
import { jobQueue } from "./automation/queue";
import { maySendMail } from "./mail/permission";
import { mailProvider } from "./mail/provider";
import { mailWriteSource } from "./mail/write";
import { readSavedLanguage } from "./personal-settings/language";

/** To the owner from their own mailbox; without a connected one the bell says it was not sent. */
async function sendMail(
  ctx: OrgContext,
  {
    text,
    idempotencyKey,
    requestedAt,
  }: { text: string; idempotencyKey: string; requestedAt: string },
): Promise<"queued" | "not_sent" | "not_allowed" | MailSendingRefusal> {
  const member = await memberContext(ctx.orgId, ctx.userId);
  if (!member) return "not_sent";
  if (!(await maySendMail(member))) return "not_allowed";
  const source = await mailWriteSource.create(ctx);
  const mailbox = await connectedMailbox(source.repository, ctx.orgId, ctx.userId);
  if (!mailbox) return "not_sent";
  const [owner] = await getDb()
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  if (!owner) return "not_sent";
  const t = translator((await readSavedLanguage(ctx.userId)) ?? defaultLanguage());
  try {
    await createMailOutbox(ctx, {
      ...source,
      ...mailProvider,
      internalSender: true,
      right: { kind: "email" },
      requestedAt,
    }).compose({
      idempotencyKey,
      mailboxId: mailbox.id,
      from: { address: mailbox.address ?? owner.email },
      to: [{ address: owner.email }],
      subject: t("stickyNotes.mailSubject"),
      summary: text,
    });
    return "queued";
  } catch (error) {
    // A refused address is no reason to try the reminder again.
    if (isAppError(error)) return mailSendingRefusal(error) ?? "not_sent";
    throw error;
  }
}

export const stickyNotes = new StickyNotes({ jobQueue, sendMail });
