import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { meetingsFilterGroups } from "./list-filters";
import { meetingsListQueryConfig } from "./list-query-config";
import { renderMeetingQuickCreate } from "./meeting-quick-create";

export { MEETINGS_PRESENTATIONS, MEETINGS_SORT_FIELD_LABELS } from "./list-query-config";

export const MEETINGS_LIST_CURRENCY_CODE = "TRY";

export const meetingsListPageConfig: ModuleListScreenConfig = {
  ...meetingsListQueryConfig,
  pluralLabel: "Meetings",
  singularLabel: "Meeting",
  createLabel: "Create Meeting",
  quickCreate: renderMeetingQuickCreate,
  filterTitle: "Filter Meetings by",
  filterGroups: meetingsFilterGroups,
  pinnedViews: ["All Meetings"],
  listVariant: "activities",
  actionsMenuWidth: 160,
  rowEditLink: true,
  rowTools: ["edit", "note"],
  relatedToPictogram: true,
  badgeColumn: false,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
  },
};
