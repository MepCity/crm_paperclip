import type { TimelineFilterOption, TimelineSubtab } from "@/components/records/detail/timeline";
import {
  ACCOUNTS_TIMELINE_MODULE_OPTIONS,
  ACCOUNTS_TIMELINE_SOURCE_OPTIONS,
} from "../accounts/accounts-timeline";
import { englishCrm } from "../leads/crm-i18n";
import { buildTimelineSubtabs } from "../leads/leads-timeline";

export const DEALS_TIMELINE_SUBTABS: readonly TimelineSubtab[] = buildTimelineSubtabs(englishCrm);

export const DEALS_TIMELINE_MODULE_OPTIONS: readonly TimelineFilterOption[] =
  ACCOUNTS_TIMELINE_MODULE_OPTIONS;

export const DEALS_TIMELINE_SOURCE_OPTIONS: readonly TimelineFilterOption[] =
  ACCOUNTS_TIMELINE_SOURCE_OPTIONS;

export function normalizeDealsEventKind(kind: string): string {
  return kind;
}
