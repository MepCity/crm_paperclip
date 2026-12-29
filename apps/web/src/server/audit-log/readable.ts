import type { OrgContext } from "@crm/core";
import type { ReadableRecord } from "@crm/core/audit-log";
import { isAppError } from "@crm/core/errors";
import { canViewFeature } from "@/lib/access/settings-gate";
import { listReportItems } from "@/lib/definitions/reports";
import { getRecordService } from "@/lib/records";
import { currentReportId } from "@/modules/reports/ready-made";
import { recordName } from "@/server/record-name";

/**
 * Records as the viewer of the audit log may read them; null for one they may not. Values are also
 * uncovered in a report, which is then what the entry is about.
 */
export function auditedRecord(ctx: OrgContext): ReadableRecord {
  const records = getRecordService(ctx);
  let reports: ReturnType<typeof listReportItems> | undefined;
  return async (module, id) => {
    // Only the ids of records are numbers.
    if (!/^\d+$/.test(id)) {
      // As the page of the report decides, which is asked once for all entries.
      reports ??= canViewFeature(ctx, "reports").then((may) => (may ? listReportItems(ctx) : []));
      const report = (await reports).find(
        (item) => item.id === currentReportId(id) && !item.deleted,
      );
      return report ? { name: report.name, fields: {} } : null;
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
