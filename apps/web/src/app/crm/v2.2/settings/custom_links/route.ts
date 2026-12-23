import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { customLinks } from "@/server/custom-actions/service";

export const dynamic = "force-dynamic";

/** The links of `?module=` that the reader's profile may use, without their addresses. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await customLinks().offered(ctx, query.module ?? "") }),
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
