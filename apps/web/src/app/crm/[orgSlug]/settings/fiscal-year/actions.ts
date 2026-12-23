"use server";

import { previewFiscalYear, saveFiscalYear } from "@crm/core";
import type { FiscalYearInput } from "@crm/core/format";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

/** How many forecasts saving this fiscal year would delete. */
export async function previewFiscalYearAction(
  orgSlug: string,
  input: FiscalYearInput,
): Promise<ActionState & { deletes?: number }> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    return { status: "success", deletes: await previewFiscalYear(org, input) };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function saveFiscalYearAction(
  orgSlug: string,
  input: FiscalYearInput,
  deletedForecasts: number,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await saveFiscalYear(org, input, new Date(), deletedForecasts);
    await noteSettings(org, { area: "fiscal_year", action: "updated" });
  } catch (error) {
    return actionErrorState(error);
  }
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
