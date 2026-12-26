"use server";

import type { AudienceSubject } from "@crm/core/audience/model";
import { saveServerAudience, withdrawConnection } from "@crm/core/mcp";
import { revalidatePath } from "next/cache";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

export async function saveAudience(
  orgSlug: string,
  server: string,
  audience: readonly AudienceSubject[] | null,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "the server management right is checked by the service");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await saveServerAudience(ctx, server, audience);
    revalidatePath(`/crm/${orgSlug}/settings/mcp`);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function withdraw(orgSlug: string, id: string): Promise<ActionState> {
  declareActionExempt("memberOnly", "ends a connection the member made; others are not found");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await withdrawConnection(ctx, id);
    revalidatePath(`/crm/${orgSlug}/settings/personal-settings`);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}
