import type { ReportInput } from "@crm/core/definitions";
import { isCategoryPath } from "@crm/core/definitions/report-categories";
import type { Criteria, FieldDefinition } from "@crm/core/records";

/** Conditions somebody adds while reading a report. They are never stored with it. */
export const MAX_QUICK_FILTERS = 5;
const TYPES = ["date", "datetime", "boolean", "ownerlookup", "picklist", "multiselectpicklist"];
/** As documented for the reference CRM: dates, checkboxes, people and picklists. */
export const isQuickFilterField = (field: FieldDefinition) =>
  !isCategoryPath(field.apiName) && TYPES.includes(field.dataType);

/** Up to five conditions on one level. */
export const isQuickFilter = (filter: Criteria): boolean =>
  "group" in filter
    ? filter.group.length <= MAX_QUICK_FILTERS && filter.group.every((part) => !("group" in part))
    : true;

/** The report narrowed by the filter; its own conditions always stay. */
export function withFilter<T extends Pick<ReportInput, "criteria">>(
  report: T,
  filter: Criteria | null,
): T {
  const { criteria } = report;
  if (!filter) return report;
  if (!criteria) return { ...report, criteria: filter };
  // One level where possible, so that the record service answers all it can.
  const parts = (part: Criteria) =>
    "group" in part && part.groupOperator === "and" ? part.group : [part];
  return {
    ...report,
    criteria: { groupOperator: "and", group: [...parts(criteria), ...parts(filter)] },
  };
}
