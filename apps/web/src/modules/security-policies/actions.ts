"use server";

import type { OrgContext } from "@crm/core";
import {
  clientAddress,
  deleteSecurityPolicy,
  orderSecurityPolicies,
  type PolicyInput,
  type PolicyRules,
  saveDefaultPolicy,
  saveSecurityPolicy,
} from "@crm/core/security";
import { headers } from "next/headers";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

/** The service asks for more: only administrators change policies. It writes the audit entries. */
async function change(
  orgSlug: string,
  work: (ctx: OrgContext, address: string | null) => Promise<unknown>,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await work(ctx, clientAddress(new Headers(await headers())));
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function savePolicyAction(
  orgSlug: string,
  id: string | null,
  input: PolicyInput,
): Promise<ActionState> {
  return change(orgSlug, async (ctx, address) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await saveSecurityPolicy(ctx, id, input, address);
  });
}

export async function saveDefaultPolicyAction(
  orgSlug: string,
  rules: PolicyRules,
): Promise<ActionState> {
  return change(orgSlug, async (ctx, address) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await saveDefaultPolicy(ctx, rules, address);
  });
}

export async function deletePolicyAction(orgSlug: string, id: string): Promise<ActionState> {
  return change(orgSlug, async (ctx, address) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await deleteSecurityPolicy(ctx, id, address);
  });
}

export async function orderPoliciesAction(orgSlug: string, ids: string[]): Promise<ActionState> {
  return change(orgSlug, async (ctx, address) => {
    await requireActionPermission(ctx, { admin: "userManagement" });
    await orderSecurityPolicies(ctx, ids, address);
  });
}
