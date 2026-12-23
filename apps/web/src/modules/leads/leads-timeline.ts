import type { TimelineFilterOption, TimelineSubtab } from "@/components/records/detail/timeline";
import { type CrmTranslate, englishCrm } from "./crm-i18n";

/** Timeline subtabs; people add Interactions, the signals of the record. */
export function buildTimelineSubtabs(
  t: CrmTranslate,
  withInteractions = false,
): readonly TimelineSubtab[] {
  return [
    { id: "history", label: t("records.chrome.history") },
    ...(withInteractions ? [{ id: "interactions", label: t("records.chrome.interactions") }] : []),
  ];
}

export function buildLeadsTimelineModuleOptions(t: CrmTranslate): readonly TimelineFilterOption[] {
  return [
    { id: "notes", label: t("metadata.relatedLists.notes") },
    { id: "attachments", label: t("metadata.relatedLists.attachments") },
    { id: "tasks", label: t("metadata.modules.Tasks.plural") },
    { id: "calls", label: t("metadata.modules.Calls.plural") },
    { id: "meetings", label: t("metadata.modules.Meetings.plural") },
    { id: "emails", label: t("metadata.relatedLists.emails") },
  ];
}

export function buildLeadsTimelineSourceOptions(t: CrmTranslate): readonly TimelineFilterOption[] {
  return [
    { id: "workflow", label: t("crm.timeline.workflowRules") },
    { id: "manual", label: t("crm.timeline.manual") },
    { id: "import", label: t("common.actions.import") },
  ];
}

export const LEADS_TIMELINE_SUBTABS: readonly TimelineSubtab[] = buildTimelineSubtabs(
  englishCrm,
  true,
);

export const LEADS_TIMELINE_MODULE_OPTIONS: readonly TimelineFilterOption[] =
  buildLeadsTimelineModuleOptions(englishCrm);

export const LEADS_TIMELINE_SOURCE_OPTIONS: readonly TimelineFilterOption[] =
  buildLeadsTimelineSourceOptions(englishCrm);
