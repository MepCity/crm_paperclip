import type { OrgContext } from "@crm/core";
import { mailRecordModuleSchema } from "@crm/core/mail/types";
import type { RecordWriteObserver } from "@crm/core/records/write-observer";
import { mailStates } from "./state";

/** The e-mails of merged records go to the record that stays. Told twice, they move once. */
export function mergedMailObserver(ctx: OrgContext): RecordWriteObserver {
  return {
    async assertEditable() {},
    async afterWrite({ module, record, merged }) {
      const kind = mailRecordModuleSchema.safeParse(module.toLowerCase()).data;
      if (!kind || !merged?.length) return;
      const { repository } = await mailStates.open(ctx);
      for (const recordId of merged)
        await repository.moveLinks(
          ctx.orgId,
          { module: kind, recordId },
          { module: kind, recordId: record.id },
        );
    },
  };
}
