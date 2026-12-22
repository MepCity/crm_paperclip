import type { CrmTranslate } from "../leads/crm-i18n";
import {
  buildLeadsTimelineModuleOptions,
  buildLeadsTimelineSourceOptions,
  buildTimelineSubtabs,
} from "../leads/leads-timeline";
import type { ModuleScreenDefinition } from "../types";
import { buildAccountsRecordMoreMenuGroups } from "./accounts-record-more-options";
import type { AccountsRelatedListRailDefinition } from "./accounts-related-lists";
import { normalizeAccountsEventKind } from "./accounts-timeline";

type DetailRules = ModuleScreenDefinition["detail"];

/** Detail header command, More Options, rail and timeline texts in one language. */
export function accountsDetailTexts(
  t: CrmTranslate,
): Pick<DetailRules, "headerCommands" | "moreOptions" | "timeline" | "relatedListRail"> {
  return {
    headerCommands: [
      { id: "send-email", label: t("records.actions.sendEmail"), variant: "primary" },
    ],
    moreOptions: (handlers) => buildAccountsRecordMoreMenuGroups(handlers, "Account", t),
    relatedListRail: buildAccountsRelatedListRail(t),
    timeline: {
      subtabs: buildTimelineSubtabs(t),
      modules: buildLeadsTimelineModuleOptions(t),
      sources: buildLeadsTimelineSourceOptions(t),
      normalizeEventKind: normalizeAccountsEventKind,
      upcomingAutomatedActions: {
        label: t("records.chrome.upcomingActions"),
        laterModule: "M12",
      },
    },
  };
}

export function buildAccountsRelatedListRail(t: CrmTranslate): AccountsRelatedListRailDefinition {
  return {
    organizeAriaLabel: t("crm.related.organizeAccountsDetails"),
    linksGroup: {
      title: t("metadata.relatedLists.links"),
      addLink: { id: "add-link", label: t("metadata.relatedLists.addLink"), moduleKey: "M11" },
    },
  };
}
