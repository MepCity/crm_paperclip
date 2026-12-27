import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { MailDraftStore } from "@crm/core/mail";
import { ownedReplyMessage, replySenderId } from "@crm/core/mail/sender-policy";
import { getRecordService } from "@/lib/records";
import { blobs } from "@/server/documents/service";
import { mailStates } from "./state";

export async function readMailDraft(ctx: OrgContext, id: string) {
  const draft = await getDraftStore(ctx).get(id);
  if (!draft.replyToMessageId) return draft;
  const { repository } = await mailStates.open(ctx);
  const parent = await ownedReplyMessage(repository, ctx, draft.replyToMessageId);
  return parent ? { ...draft, replySenderId: await replySenderId(repository, ctx, parent) } : draft;
}

export function getDraftStore(ctx: OrgContext): MailDraftStore {
  return new MailDraftStore(ctx, {
    blobs,
    async assertRecord(module, id) {
      await getRecordService(ctx).get(module, id);
      const { profileKind, permissions } = await getAccessSnapshot(ctx);
      const allowed: readonly string[] = permissions.email.send;
      if (profileKind !== "administrator" && !allowed.includes(module)) {
        throw new ForbiddenError();
      }
    },
  });
}
