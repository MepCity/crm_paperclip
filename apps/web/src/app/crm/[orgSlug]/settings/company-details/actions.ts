"use server";

import { setOrganizationTimeZone } from "@crm/core";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getAutomation } from "@/lib/automation";
import { requireOrgContext } from "@/lib/session";

export async function saveOrganizationTimeZoneAction(
  orgSlug: string,
  timeZone: string,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await setOrganizationTimeZone(org, { timeZone });
  } catch (error) {
    return await actionErrorState(error);
  }
  // The zone is saved; date rules that could not be moved still check it when they are due.
  await getAutomation()
    .daysChanged(org.orgId)
    .catch((error) => console.error("Date rules were not moved to the new time zone", error));
  // Every screen of the organization shows times, so all of them are stale now.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
