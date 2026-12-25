import type { JoinedReportPart, ReportInput } from "@crm/core/definitions";
import { isCategoryPath } from "@crm/core/definitions/report-categories";

export function snapshotReport(input: ReportInput, sourceId?: string): JoinedReportPart {
  const { module, name, columns, criteria, aggregates, sort, related, quickViewId } = input;
  return {
    module,
    name,
    criteria,
    columns: columns.filter((field) => !isCategoryPath(field)),
    aggregates: aggregates.filter(({ field }) => !isCategoryPath(field)),
    sort: sort && !isCategoryPath(sort.field) ? sort : null,
    ...(related ? { related } : {}),
    ...(quickViewId ? { quickViewId } : {}),
    ...(sourceId ? { sourceId } : {}),
  };
}
