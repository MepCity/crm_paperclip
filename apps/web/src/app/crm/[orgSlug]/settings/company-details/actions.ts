"use server";

import {
  type CompanyDetailsInput,
  setOrganizationCompanyDetails,
  setOrganizationTimeZone,
} from "@crm/core";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getAutomation } from "@/lib/automation";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export async function saveOrganizationTimeZoneAction(
  orgSlug: string,
  timeZone: string,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await setOrganizationTimeZone(org, { timeZone });
    await noteSettings(org, {
      area: "company_details",
      action: "updated",
      targetName: timeZone,
    });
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

/** Saves the organization's own name and contact data (A6-10); administrators only. */
export async function saveCompanyDetailsAction(
  orgSlug: string,
  input: CompanyDetailsInput,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await setOrganizationCompanyDetails(org, input);
    await noteSettings(org, { area: "company_details", action: "updated" });
  } catch (error) {
    return await actionErrorState(error);
  }
  // The name shows in the organization switcher and the shell of every page.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
