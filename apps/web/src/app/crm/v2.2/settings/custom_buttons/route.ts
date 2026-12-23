import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { customButtons } from "@/server/custom-actions/service";

export const dynamic = "force-dynamic";

/** The buttons of `?module=` that the reader's profile may use, without their addresses. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await customButtons().offered(ctx, query.module ?? "") }),
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
