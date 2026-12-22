import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { MailDraftStore } from "@crm/core/mail";
import { getRecordService } from "@/lib/records";
import { blobs } from "@/server/documents/service";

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
