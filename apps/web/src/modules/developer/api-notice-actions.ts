"use server";

import { saveApiUsageNotices } from "@crm/core/api-usage";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

export async function saveApiNotices(orgSlug: string, input: unknown) {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await saveApiUsageNotices(ctx, input);
    await noteSettings(ctx, { area: "api_usage", action: "updated" });
    return saved;
  });
}
