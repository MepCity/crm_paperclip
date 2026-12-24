"use server";

import {
  type BusinessHours,
  deleteHoliday,
  deleteHolidayList,
  deleteShift,
  getCompanyCalendar,
  type Holiday,
  type OrgContext,
  type Shift,
  saveBusinessHours,
  saveHoliday,
  saveHolidayList,
  saveShift,
} from "@crm/core";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getAutomation } from "@/lib/automation";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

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
    await noteSettings(org, { area: "business_hours", action: "updated" });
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
    await noteSettings(org, {
      area: "holidays",
      action: holiday.id ? "updated" : "created",
      targetName: holiday.name,
    });
  });
}

export async function deleteHolidayAction(orgSlug: string, id: string): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    const { holidays } = await getCompanyCalendar(org.orgId);
    await deleteHoliday(org, id);
    await noteSettings(org, {
      area: "holidays",
      action: "deleted",
      targetName: holidays.find((day) => day.id === id)?.name,
    });
  });
}

export async function saveHolidayListAction(
  orgSlug: string,
  list: { id?: string; name: string },
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    await saveHolidayList(org, list);
    await noteSettings(org, {
      area: "holidays",
      action: list.id ? "updated" : "created",
      targetName: list.name,
    });
  });
}

export async function deleteHolidayListAction(orgSlug: string, id: string): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    const { holidayLists } = await getCompanyCalendar(org.orgId);
    await deleteHolidayList(org, id);
    await noteSettings(org, {
      area: "holidays",
      action: "deleted",
      targetName: holidayLists.find((list) => list.id === id)?.name ?? undefined,
    });
  });
}

export async function saveShiftAction(
  orgSlug: string,
  shift: Omit<Shift, "id"> & { id?: string },
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    await saveShift(org, shift);
    await noteSettings(org, {
      area: "business_hours",
      action: shift.id ? "updated" : "created",
      targetName: shift.name,
    });
  });
}

export async function deleteShiftAction(orgSlug: string, id: string): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  return change(orgSlug, org, async () => {
    await requireActionPermission(org, ACCESS);
    const { shifts } = await getCompanyCalendar(org.orgId);
    await deleteShift(org, id);
    await noteSettings(org, {
      area: "business_hours",
      action: "deleted",
      targetName: shifts.find((shift) => shift.id === id)?.name,
    });
  });
}
