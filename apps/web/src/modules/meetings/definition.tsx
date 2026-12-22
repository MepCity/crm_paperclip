import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { isAccountInlineEditable } from "../accounts/accounts-inline-edit";
import { formatAccountsLastUpdateLabel } from "../accounts/accounts-last-update";
import { ActivitySidePanel } from "../activity-detail";
import { activityRelatedLists } from "../activity-related-lists";
import type { ModuleScreenDefinition } from "../types";
import { MEETINGS_LIST_CURRENCY_CODE, meetingsListPageConfig } from "./list-config";
import { buildMeetingsFilterGroups } from "./list-filters";
import { MeetingParticipantsSlot } from "./meeting-participants-slot";
import {
  buildMeetingsBusinessCardFields,
  buildMeetingsDetailSections,
} from "./meetings-detail-sections";
import { meetingsFormRules } from "./meetings-form-rules";
import { meetingsRecordHeaderIdentity } from "./meetings-record-header";
import {
  buildMeetingsRecordMoreMenuGroups,
  MEETINGS_DELETE_CONFIRM_MESSAGE,
  MEETINGS_DELETE_CONFIRM_TITLE,
} from "./meetings-record-more-options";
import {
  MEETINGS_TIMELINE_MODULE_OPTIONS,
  MEETINGS_TIMELINE_SOURCE_OPTIONS,
  MEETINGS_TIMELINE_SUBTABS,
  normalizeMeetingsEventKind,
} from "./meetings-timeline";

export const meetingsScreenDefinition: ModuleScreenDefinition = {
  apiName: "Events",
  tab: "Meetings",
  singularLabel: "Meeting",
  pluralLabel: "Meetings",
  pageTitle: "Meetings",
  navigation: { id: "meetings", icon: Icons.calendar, group: "activities" },
  list: meetingsListPageConfig,
  listCurrencyCode: MEETINGS_LIST_CURRENCY_CODE,
  searchColumns: ["Event_Title", "Start_DateTime", "End_DateTime", "What_Id", "Who_Id", "Owner"],
  buildFilterGroups: buildMeetingsFilterGroups,
  form: {
    variant: "activity",
    rules: meetingsFormRules,
    inventoryChrome: true,
  },
  detail: {
    layout: "activity",
    titleGlyph: Icons.calendar,
    header: meetingsRecordHeaderIdentity,
    hasPortrait: false,
    recordNavigation: true,
    businessCard: buildMeetingsBusinessCardFields,
    sections: buildMeetingsDetailSections,
    inlineEditable: isAccountInlineEditable,
    lastUpdate: formatAccountsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    moreOptions: buildMeetingsRecordMoreMenuGroups,
    deleteTitle: MEETINGS_DELETE_CONFIRM_TITLE,
    deleteMessage: MEETINGS_DELETE_CONFIRM_MESSAGE,
    BetweenCards: ({ record }) => <MeetingParticipantsSlot record={record} />,
    SidePanel: ActivitySidePanel,
    relatedLists: activityRelatedLists("Events"),
    timeline: {
      subtabs: MEETINGS_TIMELINE_SUBTABS,
      modules: MEETINGS_TIMELINE_MODULE_OPTIONS,
      sources: MEETINGS_TIMELINE_SOURCE_OPTIONS,
      normalizeEventKind: normalizeMeetingsEventKind,
      upcomingAutomatedActions: { label: english.work.labels.upcomingActions, laterModule: "M11" },
    },
  },
};
