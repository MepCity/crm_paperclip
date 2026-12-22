import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { ActivitySidePanel } from "../activity-detail";
import { activityRelatedLists } from "../activity-related-lists";
import { isDealInlineEditable } from "../deals/deals-inline-edit";
import { formatDealsLastUpdateLabel } from "../deals/deals-last-update";
import type { ModuleScreenDefinition } from "../types";
import { TASKS_LIST_CURRENCY_CODE, tasksListPageConfig } from "./list-config";
import { buildTasksFilterGroups } from "./list-filters";
import { closeTaskPatch, isCloseTaskButtonVisible } from "./tasks-closing";
import { buildTasksBusinessCardFields, buildTasksDetailSections } from "./tasks-detail-sections";
import { TASKS_FORM_INFORMATION_COLUMNS, tasksFormRules } from "./tasks-form-rules";
import { tasksRecordHeaderIdentity } from "./tasks-record-header";
import {
  buildTasksRecordMoreMenuGroups,
  TASKS_DELETE_CONFIRM_MESSAGE,
  TASKS_DELETE_CONFIRM_TITLE,
} from "./tasks-record-more-options";
import {
  normalizeTasksEventKind,
  TASKS_TIMELINE_MODULE_OPTIONS,
  TASKS_TIMELINE_SOURCE_OPTIONS,
  TASKS_TIMELINE_SUBTABS,
} from "./tasks-timeline";

export const tasksScreenDefinition: ModuleScreenDefinition = {
  apiName: "Tasks",
  tab: "Tasks",
  singularLabel: "Task",
  pluralLabel: "Tasks",
  pageTitle: "Tasks",
  navigation: { id: "tasks", icon: Icons.check, group: "activities" },
  list: tasksListPageConfig,
  listCurrencyCode: TASKS_LIST_CURRENCY_CODE,
  searchColumns: ["Subject", "Due_Date", "Status", "Priority", "Owner"],
  buildFilterGroups: buildTasksFilterGroups,
  form: {
    variant: "activity",
    rules: tasksFormRules,
    fallbackColumns: { "Task Information": TASKS_FORM_INFORMATION_COLUMNS },
    inventoryChrome: true,
  },
  detail: {
    layout: "activity",
    header: tasksRecordHeaderIdentity,
    hasPortrait: true,
    portraitAppearance: "inline",
    portraitIcon: Icons.checkSquare,
    recordNavigation: true,
    buildHeaderCommands: (record, { editHref, save }) => [
      ...(isCloseTaskButtonVisible(record)
        ? [
            {
              id: "close-task",
              label: english.records.chrome.closeTask,
              variant: "primary" as const,
              onPress: () => void save(closeTaskPatch()),
            },
          ]
        : []),
      {
        id: "edit",
        label: english.common.actions.edit,
        variant: "secondary" as const,
        href: editHref,
      },
    ],
    businessCard: buildTasksBusinessCardFields,
    sections: buildTasksDetailSections,
    inlineEditable: isDealInlineEditable,
    lastUpdate: formatDealsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    moreOptions: buildTasksRecordMoreMenuGroups,
    deleteTitle: TASKS_DELETE_CONFIRM_TITLE,
    deleteMessage: TASKS_DELETE_CONFIRM_MESSAGE,
    SidePanel: ActivitySidePanel,
    relatedLists: activityRelatedLists("Tasks"),
    timeline: {
      subtabs: TASKS_TIMELINE_SUBTABS,
      modules: TASKS_TIMELINE_MODULE_OPTIONS,
      sources: TASKS_TIMELINE_SOURCE_OPTIONS,
      normalizeEventKind: normalizeTasksEventKind,
      upcomingAutomatedActions: { label: english.work.labels.upcomingActions, laterModule: "M11" },
    },
  },
};
