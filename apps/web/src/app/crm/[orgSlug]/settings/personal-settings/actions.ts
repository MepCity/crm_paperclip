"use server";

import { setUserTimeZone } from "@crm/core";
import { revalidatePath } from "next/cache";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

/** An empty zone returns the user to the organization's zone. */
export async function savePersonalTimeZoneAction(
  orgSlug: string,
  timeZone: string,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own time zone.");
  const org = await requireOrgContext(orgSlug);
  try {
    await setUserTimeZone(org.userId, timeZone || null);
  } catch (error) {
    return await actionErrorState(error);
  }
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
