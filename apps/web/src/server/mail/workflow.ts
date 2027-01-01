import { isSandbox, listMembers, type OrgContext } from "@crm/core";
import { type AutomationEngineOptions, mergeFields } from "@crm/core/automation";
import { outgoingFields } from "@crm/core/compliance";
import { isAppError } from "@crm/core/errors";
import { htmlToPlainText } from "@crm/core/mail/html-text";
import { createMailOutbox } from "@crm/core/mail/outbox";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { automaticSender } from "@crm/core/mail/sender-policy";
import type { ModuleApiName } from "@crm/core/records";
import { getRecordService } from "@/lib/records";
import { maySendMail } from "./permission";
import { mailProvider } from "./provider";
import { mailSendingNow } from "./sending";
import { mailStates } from "./state";
import { fillTemplate, getTemplateStore, templateSendAttachments } from "./templates";
import { mailWriteSource } from "./write";

async function missingSender(
  repository: Parameters<typeof automaticSender>[0],
  orgId: string,
  userId: string,
) {
  // A mailbox without an address of its own writes as the login of the member.
  const { reason } = await automaticSender(repository, orgId, userId, async () => undefined);
  return reason === "missing_mailbox_address" ? undefined : reason;
}

/**
 * What keeps the e-mails of workflow rules from leaving now, or from reaching everybody: for a
 * change that this member makes in the module, by the checks that `sendWorkflowMail` makes for
 * each one.
 */
export async function workflowMailLimits(ctx: OrgContext, module: string) {
  const { orgId, userId } = ctx;
  if (await isSandbox(orgId)) return ["sandbox"] as const;
  const barred = (await maySendMail(ctx, module)) ? [] : (["mail_not_permitted"] as const);
  const { state } = await mailSendingNow(orgId);
  if (state === "closed") return [...barred, "closed"] as const;
  const { repository } = await mailStates.open({ orgId });
  const unsent = await missingSender(repository, orgId, userId);
  return [...barred, ...(state === "test" ? (["test"] as const) : []), ...(unsent ? [unsent] : [])];
}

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
    if (!(await maySendMail(ctx, input.module))) return "mail_not_permitted";
    const recipients = new Set(input.recipients);
    const to = members.flatMap(({ userId, email }) =>
      recipients.has(userId) ? [{ address: email }] : [],
    );
    const { requestedAt } = input;
    await mailProvider.recipientGuard(to, actor.orgId, { at: requestedAt });
    // Without a sender nothing can be sent, whoever the recipients are.
    const unsent = await missingSender(source.repository, actor.orgId, owner.userId);
    if (unsent) return unsent;
    const outbox = createMailOutbox(ctx, {
      ...source,
      ...mailProvider,
      requestedAt,
      right: { kind: "email", module: input.module },
    });
    const records = getRecordService(ctx);
    const module = input.module as ModuleApiName;
    const record = input.recordId ? await records.get(module, input.recordId) : null;
    if (record) await records.locking.assertAllowed(module, record.id, "send_email");
    const about = input.recordId ? { module: input.module, recordId: input.recordId } : undefined;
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
