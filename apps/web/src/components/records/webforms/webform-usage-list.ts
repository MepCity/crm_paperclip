import { createElement } from "react";
import { english } from "@/i18n/catalogs";
import type { RelatedListDefinition } from "@/modules/types";
import { WebformUsageCardBody } from "./webform-usage-card-body";

export const webformUsageList = (module: string, order: number): RelatedListDefinition => ({
  id: "webform-usage",
  onlyWhenUsed: true,
  renderBody: ({ record }) =>
    record ? createElement(WebformUsageCardBody, { module, recordId: record.id }) : undefined,
  title: english.metadata.relatedLists.webformUsage,
  moduleKey: "M2",
  order,
  targetId: "related-list-webform-usage",
  emptyStateText: english.records.chrome.noRecords,
});
