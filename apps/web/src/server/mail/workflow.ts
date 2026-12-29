import { isSandbox, listMembers } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { type AutomationEngineOptions, mergeFields } from "@crm/core/automation";
import { outgoingFields } from "@crm/core/compliance";
import { isAppError } from "@crm/core/errors";
import { htmlToPlainText } from "@crm/core/mail/html-text";
import { createMailOutbox } from "@crm/core/mail/outbox";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { automaticSender } from "@crm/core/mail/sender-policy";
import type { ModuleApiName } from "@crm/core/records";
import { getRecordService } from "@/lib/records";
import { mailProvider } from "./provider";
import { isMailRecordName, recordModules } from "./service";
import { fillTemplate, getTemplateStore, templateSendAttachments } from "./templates";
import { mailWriteSource } from "./write";

/** A workflow uses the sender configured for the triggering member and the rule's existing recipient expansion. */
export const sendWorkflowMail: NonNullable<AutomationEngineOptions["sendMail"]> = async (
  actor,
  input,
) => {
  if (await isSandbox(actor.orgId)) return "no_mail_account";
  const source = await mailWriteSource.create(actor);
  try {
    const members = await listMembers(actor);
    const owner = members.find(({ userId }) => userId === actor.userId);
    if (!owner) return "no_mail_account";
    const ctx = { ...actor, role: owner.role };
    const access = await getAccessSnapshot(ctx);
    const allowed: readonly string[] = access.permissions.email.send;
    if (access.profileKind !== "administrator" && !allowed.includes(input.module)) return "refused";
    const recipients = new Set(input.recipients);
    const to = members.flatMap(({ userId, email }) =>
      recipients.has(userId) ? [{ address: email }] : [],
    );
    await mailProvider.recipientGuard(to, actor.orgId);
    // Without a sender nothing can be sent, whoever the recipients are.
    const { reason } = await automaticSender(
      source.repository,
      actor.orgId,
      owner.userId,
      async () => owner.email,
    );
    if (reason === "no_mail_account" || reason === "default_sender_unavailable") return reason;
    const outbox = createMailOutbox(ctx, { ...source, ...mailProvider });
    const records = getRecordService(ctx);
    const module = input.module as ModuleApiName;
    const record = input.recordId ? await records.get(module, input.recordId) : null;
    if (record) await records.locking.assertAllowed(module, record.id, "send_email");
    const about =
      input.recordId && isMailRecordName(input.module)
        ? { module: recordModules[input.module], recordId: input.recordId }
        : undefined;
    let subject = input.subject;
    let body = input.body;
    let bodyHtml: string | undefined;
    let attachments: NonNullable<Parameters<typeof outbox.compose>[0]["attachments"]> = [];
    if (input.templateId) {
      const store = getTemplateStore(ctx);
      const template = await store.get(input.templateId);
      if (template.status !== "active" || template.module !== input.module) return "refused";
      ({ subject, bodyHtml } = await fillTemplate(ctx, template, input.recordId));
      body = htmlToPlainText(bodyHtml);
      attachments = await templateSendAttachments(ctx, template.id);
    } else if (subject.includes("${") || body.includes("${")) {
      const fields = record ? ((await outgoingFields(ctx, module, record, "external")) ?? {}) : {};
      const definitions = record ? (await records.getModule(module)).fields : [];
      const people = new Map(members.map(({ userId, name }) => [userId, name]));
      subject = mergeFields(subject, fields, ctx.timeZone ?? "UTC", definitions, people);
      body = mergeFields(body, fields, ctx.timeZone ?? "UTC", definitions, people);
    }
    await outbox.compose(
      {
        idempotencyKey: input.idempotencyKey,
        to,
        subject: subject.slice(0, 998),
        summary: body.slice(0, 2000),
        bodyRef: input.idempotencyKey,
        attachments,
      },
      { body, bodyHtml, templateId: input.templateId },
      about,
    );
    return "queued";
  } catch (error) {
    const refusal = mailSendingRefusal(error);
    if (refusal) return refusal;
    if (isAppError(error)) {
      if (error.code === "mail_not_connected") return "no_mail_account";
      if (error.code === "default_sender_unavailable") return "default_sender_unavailable";
      return "refused";
    }
    throw error;
  }
};
