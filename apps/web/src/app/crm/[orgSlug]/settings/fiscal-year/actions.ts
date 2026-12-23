"use server";

import { saveFiscalYear } from "@crm/core";
import type { FiscalYearInput } from "@crm/core/format";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export async function saveFiscalYearAction(
  orgSlug: string,
  input: FiscalYearInput,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await saveFiscalYear(org, input);
    await noteSettings(org, { area: "fiscal_year", action: "updated" });
  } catch (error) {
    return actionErrorState(error);
  }
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}
