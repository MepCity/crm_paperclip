import { SCRIPT_PAGES } from "@crm/core/client-code";
import { NotFoundError } from "@crm/core/errors";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { getClientScripts } from "@/lib/client-code";

export const dynamic = "force-dynamic";

/** The scripts that run on one page of a module, for whoever may open it. */
export const GET = apiRoute(
  async ({ ctx, query }) => {
    const page = SCRIPT_PAGES.find((known) => known === query.page);
    if (!page) throw new NotFoundError();
    return { scripts: await getClientScripts().forPage(ctx, query.module ?? "", page) };
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
