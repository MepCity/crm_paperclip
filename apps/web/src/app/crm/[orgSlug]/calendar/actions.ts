"use server";

import { getCalendarPreferenceRepository } from "@crm/core/definitions/runtime";
import { getUiTranslations } from "@/i18n/request";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { requireOrgContext } from "@/lib/session";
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
