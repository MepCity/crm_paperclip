"use server";

import { throughChannel } from "@crm/core/access";
import { getCalendarPreferenceRepository } from "@crm/core/definitions/runtime";
import type { RecordData } from "@crm/core/records";
import { getUiTranslations } from "@/i18n/request";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { CALENDAR_VIEWS, type CalendarView } from "@/modules/calendar/calendar-model";
import { ownMeetings } from "@/modules/calendar/calendar-transfer";
import { validCalendarPreferences } from "@/modules/calendar/preferences";

/** The signed-in user's own week start, working days and working hours. */
export async function saveCalendarPreferencesAction(
  orgSlug: string,
  value: unknown,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own calendar preferences.");
  const org = await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  const preferences = validCalendarPreferences(value);
  if (!preferences) return { status: "error", message: t("modules.calendar.settingsInvalid") };
  try {
    const repository = await getCalendarPreferenceRepository();
    const { kinds, ...rest } = preferences;
    await repository.put(org.orgId, org.userId, {
      ...rest,
      workDays: [...rest.workDays],
      ...(kinds ? { kinds: [...kinds] } : {}),
    });
  } catch {
    return { status: "error", message: t("modules.calendar.settingsFailed") };
  }
  return { status: "success" };
}

/** Remembers the view the signed-in user chose last, and nothing else they have not chosen. */
export async function rememberCalendarViewAction(orgSlug: string, view: string): Promise<void> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own calendar preferences.");
  const org = await requireOrgContext(orgSlug);
  if (!CALENDAR_VIEWS.includes(view as CalendarView)) return;
  const repository = await getCalendarPreferenceRepository();
  const stored = await repository.get(org.orgId, org.userId);
  await repository.put(org.orgId, org.userId, { ...stored, defaultView: view as CalendarView });
}

/** The signed-in user's own meetings for a calendar file, without what must not be exported. */
export async function ownMeetingsForFile(orgSlug: string): Promise<RecordData[]> {
  declareActionExempt("memberOnly", "Reads through the record service with the user's own rights.");
  const ctx = await requireOrgContext(orgSlug);
  return throughChannel("export", () => ownMeetings(getRecordService(ctx)));
}
