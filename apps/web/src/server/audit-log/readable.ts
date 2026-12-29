import type { OrgContext } from "@crm/core";
import type { ReadableRecord } from "@crm/core/audit-log";
import { isAppError } from "@crm/core/errors";
import { readableReportName } from "@/lib/definitions/reports";
import { getRecordService } from "@/lib/records";
import { recordName } from "@/server/record-name";

/**
 * Records as the viewer of the audit log may read them; null for one they may not. Values are also
 * uncovered in a report, which is then what the entry is about.
 */
export function auditedRecord(ctx: OrgContext): ReadableRecord {
  const records = getRecordService(ctx);
  return async (module, id) => {
    // Only the ids of records are numbers.
    if (!/^\d+$/.test(id)) {
      const name = await readableReportName(ctx, id);
      return name === null ? null : { name, fields: {} };
    }
    try {
      const record = await records.get(module, id);
      return { name: recordName(module, record, "") || null, fields: record.fields };
    } catch (error) {
      if (isAppError(error)) return null;
      throw error;
    }
  };
}
