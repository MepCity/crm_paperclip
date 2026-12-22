"use server";

import { setOrganizationTimeZone } from "@crm/core";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import { type ActionState, toActionState } from "@/lib/action";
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
    return toActionState(error);
  }
  // Every screen of the organization shows times, so all of them are stale now.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
