import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { renderCallsCreateControl } from "./calls-create-control";
import { callsFilterGroups } from "./list-filters";
import { callsListQueryConfig } from "./list-query-config";

export { CALLS_PRESENTATIONS, CALLS_SORT_FIELD_LABELS } from "./list-query-config";

export const CALLS_LIST_CURRENCY_CODE = "TRY";

export const callsListPageConfig: ModuleListScreenConfig = {
  ...callsListQueryConfig,
  renderCreateControl: renderCallsCreateControl,
  pluralLabel: "Calls",
  singularLabel: "Call",
  createLabel: "Create Call",
  filterTitle: "Filter Calls by",
  filterGroups: callsFilterGroups,
  pinnedViews: ["All Calls"],
  listVariant: "activities",
  rowEditLink: true,
  rowTools: ["edit", "note", "ellipsis"],
  actionsMenuWidth: 143,
  badgeColumn: false,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
  },
};
