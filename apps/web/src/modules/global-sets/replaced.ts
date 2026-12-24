import type { ValueImpact } from "@crm/core/records/global-set-service";

/** Whether every value that records hold has another one to go to, and none is named elsewhere. */
export const isReplaced = (
  impacts: readonly ValueImpact[],
  replace: Readonly<Record<string, string>>,
) => impacts.every(({ value, records, uses }) => !uses.length && (!records || replace[value]));
