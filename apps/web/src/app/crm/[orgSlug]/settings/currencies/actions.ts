"use server";

import { getAccessSnapshot } from "@crm/core/access";
import {
  type AddCurrencyInput,
  type CurrencyPatch,
  CurrencyService,
  type HomeCurrencyInput,
} from "@crm/core/records/currency-service";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

async function change(orgSlug: string, work: () => Promise<unknown>): Promise<ActionState> {
  try {
    await work();
  } catch (error) {
    return actionErrorState(error);
  }
  // Amounts appear on every page of the organization.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}

const ACCESS = { admin: "manageCurrencies" } as const;

export async function confirmHomeCurrencyAction(
  orgSlug: string,
  input: HomeCurrencyInput,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(orgSlug, async () => {
    await requireActionPermission(ctx, ACCESS);
    await new CurrencyService(ctx, getAccessSnapshot).confirmHome(input);
    await noteSettings(ctx, { area: "currencies", action: "updated", targetName: input.isoCode });
  });
}

export async function addCurrencyAction(
  orgSlug: string,
  input: AddCurrencyInput,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(orgSlug, async () => {
    await requireActionPermission(ctx, ACCESS);
    await new CurrencyService(ctx, getAccessSnapshot).add(input);
    await noteSettings(ctx, { area: "currencies", action: "created", targetName: input.isoCode });
  });
}

export async function updateCurrencyAction(
  orgSlug: string,
  isoCode: string,
  input: CurrencyPatch,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(orgSlug, async () => {
    await requireActionPermission(ctx, ACCESS);
    await new CurrencyService(ctx, getAccessSnapshot).update(isoCode, input);
    await noteSettings(ctx, { area: "currencies", action: "updated", targetName: isoCode });
  });
}
