import { NotFoundError } from "@crm/core/errors";
import { htmlToPlainText } from "@crm/core/mail/html-text";
import type { OutboxOptions } from "@crm/core/mail/outbox";
import type { ModuleApiName } from "@crm/core/records";
import { getRecordService } from "@/lib/records";
import { mailProvider } from "./provider";
import { mailState } from "./state";
import { fillTemplate, getTemplateStore, templateSendAttachments } from "./templates";

export const automationOutbox: OutboxOptions = {
  ...mailState,
  ...mailProvider,
  recordAddressLookup: { findByAddress: async () => [] },
  canReadRecord: () => false,
  async renderAutomationTemplate(ctx, record, templateId) {
    if (!templateId) return null;
    try {
      const template = await getTemplateStore(ctx).get(templateId);
      if (template.module !== record.module || template.status !== "active") return null;
      await getRecordService(ctx).locking.assertAllowed(
        record.module as ModuleApiName,
        record.id,
        "send_email",
      );
      const { subject, bodyHtml } = await fillTemplate(ctx, template, record.id);
      return {
        subject,
        bodyHtml,
        body: htmlToPlainText(bodyHtml),
        templateId,
        attachments: await templateSendAttachments(ctx, templateId),
      };
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  },
};
