"use server";

import { saveApiUsageNotices } from "@crm/core/api-usage";
import { answered } from "@/modules/functions/result";

export async function saveApiNotices(orgSlug: string, input: unknown) {
  return answered(orgSlug, (ctx) => saveApiUsageNotices(ctx, input));
}
