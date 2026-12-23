"use server";

import type { OrgContext } from "@crm/core";
import {
  deleteTrustedDomain,
  saveTrustedDomain,
  type TrustedDomainInput,
} from "@crm/core/security";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

/** The service asks for more: only administrators change the list. It writes the audit entries. */
async function change(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<void>,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await work(ctx);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function saveTrustedDomainAction(
  orgSlug: string,
  id: string | null,
  input: TrustedDomainInput,
): Promise<ActionState> {
  return change(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await saveTrustedDomain(ctx, id, input);
  });
}

export async function deleteTrustedDomainAction(orgSlug: string, id: string): Promise<ActionState> {
  return change(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await deleteTrustedDomain(ctx, id);
  });
}
