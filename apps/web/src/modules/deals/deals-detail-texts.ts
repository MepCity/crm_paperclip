import type { CrmTranslate } from "../leads/crm-i18n";
import {
  buildLeadsTimelineModuleOptions,
  buildLeadsTimelineSourceOptions,
  buildTimelineSubtabs,
} from "../leads/leads-timeline";
import { recordMoreMenu } from "../record-page-table";
import type { ModuleScreenDefinition, RelatedListRailChromeDefinition } from "../types";
import { normalizeDealsEventKind } from "./deals-timeline";

type DetailRules = ModuleScreenDefinition["detail"];

/** Detail header command, More Options, rail and timeline texts in one language. */
export function dealsDetailTexts(
  t: CrmTranslate,
): Pick<DetailRules, "headerCommands" | "moreOptions" | "timeline" | "relatedListRail"> {
  return {
    headerCommands: [
      { id: "send-email", label: t("records.actions.sendEmail"), variant: "primary" },
    ],
    moreOptions: (handlers) => recordMoreMenu("Deals", handlers, t),
    relatedListRail: buildDealsRelatedListRail(t),
    timeline: {
      subtabs: buildTimelineSubtabs(t),
      modules: buildLeadsTimelineModuleOptions(t),
      sources: buildLeadsTimelineSourceOptions(t),
      normalizeEventKind: normalizeDealsEventKind,
    },
  };
}

export function buildDealsRelatedListRail(t: CrmTranslate): RelatedListRailChromeDefinition {
  return {
    organizeAriaLabel: t("crm.moreOptions.organizeDealDetails"),
    linksGroup: {
      title: t("metadata.relatedLists.links"),
      addLink: { id: "add-link", label: t("metadata.relatedLists.addLink"), moduleKey: "M11" },
    },
  };
}
