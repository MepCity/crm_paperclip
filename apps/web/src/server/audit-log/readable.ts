import type { OrgContext } from "@crm/core";
import type { ReadableRecord } from "@crm/core/audit-log";
import { isAppError } from "@crm/core/errors";
import { getRecordService } from "@/lib/records";
import { recordName } from "@/server/record-name";

/** Records as the viewer of the audit log may read them; null for one they may not. */
export function auditedRecord(ctx: OrgContext): ReadableRecord {
  const records = getRecordService(ctx);
  return async (module, id) => {
    try {
      const record = await records.get(module, id);
      return { name: recordName(module, record, "") || null, fields: record.fields };
    } catch (error) {
      if (isAppError(error)) return null;
      throw error;
    }
  };
}
