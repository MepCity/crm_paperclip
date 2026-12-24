import { type OrgContext, withOrg } from "@crm/core";
import { defaultLanguage } from "@crm/core/default-language";
import { isAppError } from "@crm/core/errors";
import type { EmailTemplateContent } from "@crm/core/mail";
import { htmlToPlainText } from "@crm/core/mail/html-text";
import { escapeHtml, hasUnsubscribeLink, unsubscribeToken } from "@crm/core/mail/merge";
import { createMailOutbox } from "@crm/core/mail/outbox";
import { translator } from "@/i18n/catalogs";
import { mailProvider } from "@/server/mail/provider";
import { isMailRecordName, recordModules } from "@/server/mail/service";
import { mailStates } from "@/server/mail/state";
import { fillTemplate, getTemplateStore } from "@/server/mail/templates";
import { mailWriteSource } from "@/server/mail/write";
import { readSavedLanguage } from "@/server/personal-settings/language";
import type { senderOf } from "./service";

export const isRefusal = (error: unknown) =>
  isAppError(error) &&
  ["validation", "not_found", "forbidden", "permission_denied", "field_forbidden"].includes(
    error.code,
  );
/** Whether the outbox refused a message, so that trying again would not help. */
export const isRefusedMessage = (error: unknown) =>
  isRefusal(error) || (isAppError(error) && error.code === "record_locked");

/** The body as it leaves: with a way out of the mailings, whatever the template says. */
async function withWayOut(ctx: OrgContext, bodyHtml: string): Promise<string> {
  if (hasUnsubscribeLink(bodyHtml)) return bodyHtml;
  const t = translator((await readSavedLanguage(ctx.userId)) ?? defaultLanguage());
  const label = escapeHtml(t("massMail.links.linkText"));
  return `${bodyHtml}<p style="font-size:12px"><a href="${unsubscribeToken(null)}">${label}</a></p>`;
}

/**
 * Writes one template to many records, in the name and with the rights of `ctx`: mass e-mail and
 * macros. `owner` is who may read the template when that is somebody else.
 */
export async function openTemplateWriter(
  ctx: OrgContext,
  {
    template,
    sender,
    owner = ctx,
  }: {
    template: EmailTemplateContent;
    sender: NonNullable<Awaited<ReturnType<typeof senderOf>>>;
    owner?: OrgContext;
  },
) {
  const content = { ...template, bodyHtml: await withWayOut(ctx, template.bodyHtml) };
  const outbox = createMailOutbox(ctx, {
    ...(await mailWriteSource.create(ctx)),
    ...(await mailStates.open(ctx)),
    ...mailProvider,
  });
  const files = await withOrg(owner, (tx) => getTemplateStore(owner).filesOf(tx, template.id));
  const attachments = files
    .filter((file) => !file.inline)
    .map(({ id, name, byte_size, media_type }) => ({
      id,
      name,
      size: Number(byte_size),
      contentType: media_type,
      blobRef: `template:${template.id}:${id}`,
    }));
  /** Fills in the record; the answer puts the message into the outbox and gives its id. */
  return async (recordId: string, address: string, key: string): Promise<() => Promise<string>> => {
    const { subject, bodyHtml } = await fillTemplate(ctx, content, recordId);
    const body = htmlToPlainText(bodyHtml);
    return async () => {
      const item = await outbox.compose(
        {
          idempotencyKey: key,
          mailboxId: sender.mailboxId,
          from: sender.from,
          to: [{ address }],
          subject: subject.slice(0, 998),
          summary: body.slice(0, 2000),
          bodyRef: key,
          attachments,
        },
        { body, bodyHtml, templateId: template.id },
        isMailRecordName(template.module)
          ? { module: recordModules[template.module], recordId }
          : undefined,
      );
      return item.id;
    };
  };
}
