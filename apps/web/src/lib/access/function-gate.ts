import { isFunctionAdmin } from "@crm/core/functions";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/session";

/** Functions and schedules are for administrators only; no profile key opens them to others. */
export async function requireFunctionOrg(orgSlug: string) {
  const ctx = await requireOrgContext(orgSlug);
  if (!(await isFunctionAdmin(ctx))) notFound();
  return ctx;
}
