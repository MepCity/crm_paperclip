import type { CrmTranslate } from "../leads/crm-i18n";
import {
  buildLeadsTimelineModuleOptions,
  buildLeadsTimelineSourceOptions,
  buildTimelineSubtabs,
} from "../leads/leads-timeline";
import { recordMoreMenu } from "../record-page-table";
import type { ModuleScreenDefinition } from "../types";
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
    moreOptions: (handlers) => recordMoreMenu("Accounts", handlers, t),
    relatedListRail: buildAccountsRelatedListRail(t),
    timeline: {
      subtabs: buildTimelineSubtabs(t),
      modules: buildLeadsTimelineModuleOptions(t),
      sources: buildLeadsTimelineSourceOptions(t),
      normalizeEventKind: normalizeAccountsEventKind,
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
