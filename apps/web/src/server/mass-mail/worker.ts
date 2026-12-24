import { memberContext, type OrgContext, withOrg } from "@crm/core";
import { defaultLanguage } from "@crm/core/default-language";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type { JobHandler } from "@crm/core/jobs";
import type { EmailTemplateContent } from "@crm/core/mail";
import { htmlToPlainText } from "@crm/core/mail/html-text";
import { escapeHtml, hasUnsubscribeLink, unsubscribeToken } from "@crm/core/mail/merge";
import { createMailOutbox } from "@crm/core/mail/outbox";
import {
  MASS_MAIL_JOB_KIND,
  type MassMail,
  type MassMailSkip,
  type MassMailStop,
} from "@crm/core/mass-mail";
import { translator } from "@/i18n/catalogs";
import { mailProvider } from "@/server/mail/provider";
import { isMailRecordName, recordModules } from "@/server/mail/service";
import { mailStates } from "@/server/mail/state";
import { fillTemplate, getTemplateStore } from "@/server/mail/templates";
import { mailWriteSource } from "@/server/mail/write";
import { readSavedLanguage } from "@/server/personal-settings/language";
import { massMails, maySend, recordsOf, senderOf, sortOut } from "./service";

const BATCH = 25;

/** Thrown when it cannot go on; the creator reads why. */
class Halt extends Error {
  constructor(readonly reason: MassMailStop) {
    super(reason);
  }
}
const isRefusal = (error: unknown) =>
  isAppError(error) &&
  ["validation", "not_found", "forbidden", "permission_denied", "field_forbidden"].includes(
    error.code,
  );

async function templateOf(ctx: OrgContext, mail: MassMail): Promise<EmailTemplateContent> {
  if (!mail.templateId) throw new Halt("template_gone");
  try {
    const template = await getTemplateStore(ctx).get(mail.templateId);
    if (template.module === mail.module) return template;
  } catch (error) {
    if (!isRefusal(error)) throw error;
  }
  throw new Halt("template_gone");
}

async function audienceOf(ctx: OrgContext, mail: MassMail): Promise<string[] | null> {
  if (mail.viewId === null) return null;
  try {
    return await recordsOf(ctx, mail.module, mail.viewId);
  } catch (error) {
    if (!isRefusal(error)) throw error;
    const many = isAppError(error) && "fieldErrors" in error && "ids" in Object(error.fieldErrors);
    throw new Halt(many ? "too_many" : "list_gone");
  }
}

/** The body as it leaves: with a way out of the mailings, whatever the template says. */
async function withWayOut(ctx: OrgContext, bodyHtml: string): Promise<string> {
  if (hasUnsubscribeLink(bodyHtml)) return bodyHtml;
  const t = translator((await readSavedLanguage(ctx.userId)) ?? defaultLanguage());
  const label = escapeHtml(t("massMail.links.linkText"));
  return `${bodyHtml}<p style="font-size:12px"><a href="${unsubscribeToken(null)}">${label}</a></p>`;
}

/** Why the outbox refused a message, for the results. */
function refusalOf(error: unknown): MassMailSkip | null {
  if (!isAppError(error)) return null;
  return isRefusal(error) || error.code === "record_locked" ? "refused" : null;
}

/** The sender as they are now: still a member, allowed to send, with their account and template. */
async function senderNow(orgId: string, mail: MassMail) {
  const ctx = await memberContext(orgId, mail.createdBy);
  if (!ctx) throw new Halt("not_a_member");
  if (!(await maySend(ctx, mail.module))) throw new Halt("not_allowed");
  const sender = await senderOf(ctx, mail.mailboxId);
  if (!sender) throw new Halt("no_mailbox");
  return { ctx, sender, template: await templateOf(ctx, mail) };
}

async function send(orgId: string, mail: MassMail, checkpoint: () => Promise<void>): Promise<void> {
  const { ctx, sender, template } = await senderNow(orgId, mail);
  template.bodyHtml = await withWayOut(ctx, template.bodyHtml);
  if (mail.status === "scheduled") {
    if (!(await massMails.begin(mail, ctx.orgId, await audienceOf(ctx, mail)))) return;
  }
  const outbox = createMailOutbox(ctx, {
    ...(await mailWriteSource.create(ctx)),
    ...(await mailStates.open(ctx)),
    ...mailProvider,
  });
  const files = await withOrg(ctx, (tx) => getTemplateStore(ctx).filesOf(tx, template.id));
  const attached = files.filter((file) => !file.inline);
  const attachments = attached.map(({ id, name, byte_size, media_type }) => ({
    id,
    name,
    size: Number(byte_size),
    contentType: media_type,
    blobRef: `template:${template.id}:${id}`,
  }));
  for (;;) {
    const batch = await massMails.waiting(mail, ctx.orgId, BATCH);
    if (!batch.length) return massMails.finish(mail, ctx.orgId);
    // A long one takes a while: rights that were taken away meanwhile count from the next batch.
    const now = (await senderNow(orgId, mail)).ctx;
    const verdicts = await sortOut(
      now,
      mail.module,
      batch.flatMap(({ recordId }) => (recordId ? [recordId] : [])),
    );
    for (const { position, recordId } of batch) {
      await checkpoint();
      const verdict = (recordId && verdicts.get(recordId)) || { skip: "not_visible" as const };
      const settle = (what: Parameters<typeof massMails.settle>[3]) =>
        massMails.settle(mail, ctx.orgId, position, what);
      let result: Awaited<ReturnType<typeof settle>>;
      if ("skip" in verdict || !recordId) {
        result = await settle({ skip: "skip" in verdict ? verdict.skip : "not_visible" });
      } else {
        try {
          const { subject, bodyHtml } = await fillTemplate(now, template, recordId);
          const body = htmlToPlainText(bodyHtml);
          const key = `mass-${mail.id}-${position}`;
          result = await settle({
            address: verdict.address,
            write: async () =>
              (
                await outbox.compose(
                  {
                    idempotencyKey: key,
                    mailboxId: sender.mailboxId,
                    from: sender.from,
                    to: [{ address: verdict.address }],
                    subject: subject.slice(0, 998),
                    summary: body.slice(0, 2000),
                    bodyRef: key,
                    attachments,
                  },
                  { body, bodyHtml, templateId: template.id },
                  isMailRecordName(mail.module)
                    ? { module: recordModules[mail.module], recordId }
                    : undefined,
                )
              ).id,
          });
        } catch (error) {
          const skip = refusalOf(error);
          if (!skip) throw error;
          result = await settle({ skip });
        }
      }
      if (result === "over") return;
      if (result === "limit") break;
    }
  }
}

/** Writes the messages of one mass e-mail, from wherever an earlier run stopped. */
export const massMailHandler = (): JobHandler => ({
  kind: MASS_MAIL_JOB_KIND,
  version: 1,
  isCurrent: async () => true,
  async run({ organizationId, job, checkpoint }) {
    const { massMailId = "", runGeneration } = job.payload;
    let mail: MassMail;
    try {
      mail = await massMails.get({ orgId: organizationId }, massMailId);
    } catch (error) {
      if (isAppError(error) && error.code === new NotFoundError().code) return;
      throw error;
    }
    if (String(mail.generation) !== runGeneration) return;
    if (mail.status !== "scheduled" && mail.status !== "sending") return;
    try {
      await send(organizationId, mail, checkpoint);
    } catch (error) {
      if (!(error instanceof Halt)) throw error;
      await massMails.fail(organizationId, mail.id, mail.generation, error.reason);
    }
  },
  async onFailed({ organizationId, payload: { massMailId = "", runGeneration } }) {
    await massMails.fail(organizationId, massMailId, Number(runGeneration), "failed");
  },
});
