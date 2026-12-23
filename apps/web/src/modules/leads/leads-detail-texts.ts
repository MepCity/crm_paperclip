import type { ModuleScreenDefinition } from "../types";
import type { CrmTranslate } from "./crm-i18n";
import { buildLeadsRecordMoreMenuGroups } from "./leads-record-more-options";
import {
  buildLeadsTimelineModuleOptions,
  buildLeadsTimelineSourceOptions,
  buildTimelineSubtabs,
} from "./leads-timeline";

type DetailRules = ModuleScreenDefinition["detail"];

/** Lead detail header commands, More Options and timeline texts in one language. */
export function leadsDetailTexts(
  t: CrmTranslate,
): Pick<DetailRules, "buildHeaderCommands" | "moreOptions" | "relatedListRail" | "timeline"> {
  return {
    buildHeaderCommands: (record, { editHref }) => [
      {
        id: "send-email",
        label: t("records.actions.sendEmail"),
        variant: "primary",
      },
      ...(record.fields.Converted__s === true
        ? []
        : [
            {
              id: "convert",
              label: t("records.actions.convert"),
              variant: "secondary" as const,
              href: editHref.replace(/\/edit$/, "/convert"),
            },
          ]),
      {
        id: "edit",
        label: t("common.actions.edit"),
        variant: "secondary" as const,
        href: editHref,
      },
    ],
    relatedListRail: {
      organizeAriaLabel: t("crm.related.organizeLeadsDetails"),
      linksGroup: {
        title: t("metadata.relatedLists.links"),
        addLink: { id: "add-link", label: t("metadata.relatedLists.addLink"), moduleKey: "M11" },
      },
    },
    moreOptions: (handlers) => buildLeadsRecordMoreMenuGroups(handlers, t),
    timeline: {
      subtabs: buildTimelineSubtabs(t, true),
      modules: buildLeadsTimelineModuleOptions(t),
      sources: buildLeadsTimelineSourceOptions(t),
      normalizeEventKind: (kind) => (kind === "lead_image_upload" ? "image_upload" : kind),
    },
  };
}
