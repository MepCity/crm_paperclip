"use server";

import { throughChannel } from "@crm/core/access";
import { getCalendarPreferenceRepository } from "@crm/core/definitions/runtime";
import type { RecordData } from "@crm/core/records";
import { getUiTranslations } from "@/i18n/request";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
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
    await repository.put(org.orgId, org.userId, {
      ...preferences,
      workDays: [...preferences.workDays],
    });
  } catch {
    return { status: "error", message: t("modules.calendar.settingsFailed") };
  }
  return { status: "success" };
}

/** The signed-in user's own meetings for a calendar file, without what must not be exported. */
export async function ownMeetingsForFile(orgSlug: string): Promise<RecordData[]> {
  declareActionExempt("memberOnly", "Reads through the record service with the user's own rights.");
  const ctx = await requireOrgContext(orgSlug);
  return throughChannel("export", () => ownMeetings(getRecordService(ctx)));
}
