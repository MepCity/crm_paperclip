import { checkHealth } from "@crm/core";
import { schemaGate } from "@crm/core/schema-gate";
import { exemptRoute } from "@/lib/access/route-permission";

export const dynamic = "force-dynamic";

export const GET = exemptRoute(
  "public",
  "Liveness probe without data.",
  async (): Promise<Response> => {
    // A code for the operator, never the names of tables or migrations.
    const state = await schemaGate().state();
    if (state !== "ready")
      return Response.json({ status: "unavailable", reason: state }, { status: 503 });
    try {
      await checkHealth();
      return Response.json({ status: "ok" });
    } catch {
      return Response.json({ status: "unavailable" }, { status: 503 });
    }
  },
);
