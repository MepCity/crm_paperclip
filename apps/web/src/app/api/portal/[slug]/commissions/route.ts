import { isAppError } from "@crm/core/errors";
import type { PartnerCommission } from "@crm/core/incentives";
import { PORTAL_NOT_FOUND_BODY, type PortalPrincipal } from "@crm/core/portals";
import { PARTNER_CONTACTS } from "@crm/core/records/partners";
import { exemptRoute } from "@/lib/access/route-permission";
import { incentives } from "@/server/incentives";
import { getPortalData, portalHandler, withPortalSession } from "@/server/portals";

export const dynamic = "force-dynamic";

const NAMES: Readonly<Record<string, string>> = {
  Deals: "Deal_Name",
  Deal_Registrations: "Registration_Name",
  Leads: "Last_Name",
};

/** The name of what was sold, from the first of its records that the portal shows this partner. */
async function nameOf(principal: PortalPrincipal, sources: PartnerCommission["sources"]) {
  for (const { module, id } of sources) {
    const field = NAMES[module];
    if (!field) continue;
    const found = await getPortalData().get(principal, module, id);
    const name = found.ok ? found.data.data.fields[field] : null;
    if (typeof name === "string" && name) return name;
  }
  return null;
}

export const GET = exemptRoute(
  "portal",
  "Commissions of the partner company of the portal session, without the rules (ADR 0057).",
  portalHandler((ctx) =>
    withPortalSession(ctx, async (principal) => {
      const none = { ok: false, status: 404, body: PORTAL_NOT_FOUND_BODY } as const;
      if (principal.recordModule !== PARTNER_CONTACTS) return none;
      const page = Number(new URL(ctx.request.url).searchParams.get("page") ?? 1);
      try {
        const { rows, ...sums } = await incentives().ofPartner(
          principal.orgId,
          principal.recordId,
          Number.isSafeInteger(page) && page > 0 && page <= 10_000 ? page : 1,
        );
        const named = [];
        for (const { sources, ...row } of rows)
          named.push({ ...row, name: await nameOf(principal, sources) });
        return { ok: true, status: 200, data: { ...sums, rows: named } } as const;
      } catch (error) {
        if (isAppError(error) && error.code === "not_found") return none;
        throw error;
      }
    }),
  ),
);
