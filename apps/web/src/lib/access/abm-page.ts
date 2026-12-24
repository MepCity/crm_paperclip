import type { AbmService } from "@crm/core/records/abm-service";
import { abm } from "@/lib/abm";
import { requireOrgContext } from "@/lib/session";

/** Who opens a page of account-based marketing and what they may do there. */
export async function openAbm(orgSlug: string) {
  const ctx = await requireOrgContext(orgSlug);
  const service: AbmService = abm(ctx);
  return { ctx, service, rights: await service.rights() };
}
