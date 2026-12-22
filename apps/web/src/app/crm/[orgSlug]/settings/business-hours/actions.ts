"use server";

import {
  type BusinessHours,
  deleteHoliday,
  type Holiday,
  type OrgContext,
  saveBusinessHours,
  saveHoliday,
} from "@crm/core";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getAutomation } from "@/lib/automation";
import { requireOrgContext } from "@/lib/session";

const ACCESS = { admin: "userManagement" } as const;

async function change(
  orgSlug: string,
  org: OrgContext,
  work: () => Promise<unknown>,
): Promise<ActionState> {
  try {
    await work();
  } catch (error) {
    return actionErrorState(error);
  }
  // The days are saved; date rules that could not be moved still check them when they are due.
  await getAutomation()
    .daysChanged(org.orgId)
    .catch((error) => console.error("Date rules were not moved to the new working days", error));
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}

export async function saveBusinessHoursAction(
  orgSlug: string,
  hours: BusinessHours,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    await saveBusinessHours(org, hours);
  });
}

export async function saveHolidayAction(
  orgSlug: string,
  holiday: Omit<Holiday, "id"> & { id?: string },
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    await saveHoliday(org, holiday);
  });
}

export async function deleteHolidayAction(orgSlug: string, id: string): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    await deleteHoliday(org, id);
  });
}
