import type { CrmTranslate } from "../leads/crm-i18n";
import {
  buildLeadsTimelineModuleOptions,
  buildLeadsTimelineSourceOptions,
  buildTimelineSubtabs,
} from "../leads/leads-timeline";
import type { ModuleScreenDefinition } from "../types";
import { buildContactsRecordMoreMenuGroups } from "./contacts-record-more-options";
import { normalizeContactsEventKind } from "./contacts-timeline";

type DetailRules = ModuleScreenDefinition["detail"];

/** Detail header command, More Options, rail and timeline texts in one language. */
export function contactsDetailTexts(
  t: CrmTranslate,
): Pick<DetailRules, "headerCommands" | "moreOptions" | "relatedListRail" | "timeline"> {
  return {
    headerCommands: [
      { id: "send-email", label: t("records.actions.sendEmail"), variant: "primary" },
    ],
    moreOptions: (handlers) => buildContactsRecordMoreMenuGroups(handlers, t),
    relatedListRail: {
      organizeAriaLabel: t("crm.related.organizeContactsDetails"),
      linksGroup: {
        title: t("metadata.relatedLists.links"),
        addLink: { id: "add-link", label: t("metadata.relatedLists.addLink"), moduleKey: "M11" },
      },
    },
    timeline: {
      subtabs: buildTimelineSubtabs(t, true),
      modules: buildLeadsTimelineModuleOptions(t),
      sources: buildLeadsTimelineSourceOptions(t),
      normalizeEventKind: normalizeContactsEventKind,
      upcomingAutomatedActions: {
        label: t("records.chrome.upcomingActions"),
        laterModule: "M12",
      },
    },
  };
}
