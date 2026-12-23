import { complianceSettings } from "@crm/core/compliance";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

/** Modules whose records have a data privacy section; none while the area is off. */
export const GET = apiRoute(
  async ({ ctx }) => {
    const { enabled, modules } = await complianceSettings(ctx);
    return { modules: enabled ? modules : [] };
  },
  { permission: { memberOnly: "Names of modules only; the records are read with own rights." } },
);
