import { Icons } from "@/components/ui/icon";
import { isAccountInlineEditable } from "../accounts/accounts-inline-edit";
import { formatAccountsLastUpdateLabel } from "../accounts/accounts-last-update";
import { ActivitySidePanel } from "../activity-detail";
import { activityRail, activityRelatedLists } from "../activity-related-lists";
import { documentLanguageText } from "../document-language-text";
import { recordMoreMenu } from "../record-page-table";
import type { ModuleScreenDefinition } from "../types";
import { buildCallsBusinessCardFields, buildCallsDetailSections } from "./calls-detail-sections";
import {
  CALLS_EDIT_INTENTS,
  CALLS_FORM_CANCELLED_STATUS,
  CALLS_FORM_FALLBACK_COLUMNS,
  callsFormRules,
} from "./calls-form-rules";
import { callsRecordHeaderIdentity } from "./calls-record-header";
import { isCallOverdue, isCallScheduled } from "./calls-reschedule";
import {
  CALLS_TIMELINE_MODULE_OPTIONS,
  CALLS_TIMELINE_SOURCE_OPTIONS,
  CALLS_TIMELINE_SUBTABS,
  normalizeCallsEventKind,
} from "./calls-timeline";
import { CALLS_LIST_CURRENCY_CODE, callsListPageConfig } from "./list-config";
import { buildCallsFilterGroups } from "./list-filters";

export const CALLS_CANCEL_CONFIRM_TITLE = "Cancel Call";
export const CALLS_CANCEL_CONFIRM_MESSAGE = "Are you sure you want to cancel this Call?";

export const callsScreenDefinition: ModuleScreenDefinition = {
  apiName: "Calls",
  tab: "Calls",
  singularLabel: "Call",
  pluralLabel: "Calls",
  pageTitle: "Calls",
  navigation: { id: "calls", icon: Icons.phone, group: "activities" },
  list: callsListPageConfig,
  listCurrencyCode: CALLS_LIST_CURRENCY_CODE,
  searchColumns: ["Subject", "Call_Type", "Call_Start_Time", "Call_Duration", "Owner"],
  buildFilterGroups: buildCallsFilterGroups,
  form: {
    variant: "activity",
    rules: callsFormRules,
    fallbackColumns: CALLS_FORM_FALLBACK_COLUMNS,
    inventoryChrome: true,
    editIntents: CALLS_EDIT_INTENTS,
  },
  detail: {
    layout: "activity",
    titleGlyph: Icons.phone,
    header: callsRecordHeaderIdentity,
    hasPortrait: false,
    recordNavigation: true,
    // A call to come: Reschedule Call with the other two in its arrow. Once its time has passed,
    // Mark as Completed takes that place. Other states have no such button; Edit is in More.
    buildHeaderCommands: (record, { editHref, save, navigate, confirm }) => {
      if (!isCallScheduled(record)) return [];
      const move = {
        id: "reschedule-call",
        text: "work.calls.reschedule",
        intent: "reschedule",
      } as const;
      const done = {
        id: "mark-as-completed",
        text: "work.calls.markCompleted",
        intent: "complete",
      } as const;
      const [first, second] = isCallOverdue(record) ? [done, move] : [move, done];
      return [
        {
          id: first.id,
          label: documentLanguageText(first.text),
          variant: "primary" as const,
          href: `${editHref}?intent=${first.intent}`,
          splitLabel: documentLanguageText("work.calls.rescheduleOptions"),
          splitMenu: [
            {
              id: second.id,
              label: documentLanguageText(second.text),
              onAction: () => navigate(`${editHref}?intent=${second.intent}`),
            },
            {
              id: "cancel-call",
              label: documentLanguageText("work.calls.cancel"),
              onAction: () =>
                confirm({
                  title: documentLanguageText("work.calls.cancel"),
                  message: documentLanguageText("work.calls.cancelConfirmMessage"),
                  confirmLabel: documentLanguageText("work.calls.cancel"),
                  onConfirm: () => save({ Outgoing_Call_Status: CALLS_FORM_CANCELLED_STATUS }),
                }),
            },
          ],
        },
      ];
    },
    businessCard: buildCallsBusinessCardFields,
    sections: buildCallsDetailSections,
    inlineEditable: isAccountInlineEditable,
    lastUpdate: formatAccountsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    moreOptions: (handlers) => recordMoreMenu("Calls", handlers),
    deleteTitle: "Delete Call",
    deleteMessage: "Are you sure you want to delete this Call?",
    SidePanel: ActivitySidePanel,
    relatedLists: activityRelatedLists("Calls"),
    relatedListRail: activityRail("Call"),
    timeline: {
      subtabs: CALLS_TIMELINE_SUBTABS,
      modules: CALLS_TIMELINE_MODULE_OPTIONS,
      sources: CALLS_TIMELINE_SOURCE_OPTIONS,
      normalizeEventKind: normalizeCallsEventKind,
    },
  },
};
