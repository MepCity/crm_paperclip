"use server";

import { saveApiUsageNotices } from "@crm/core/api-usage";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered } from "@/modules/functions/result";

export async function saveApiNotices(orgSlug: string, input: unknown) {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return saveApiUsageNotices(ctx, input);
  });
}
