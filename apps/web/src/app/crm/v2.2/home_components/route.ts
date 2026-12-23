import { parseInput } from "@crm/core/errors";
import { homeComponentsSchema } from "@crm/core/home-pages/model";
import { apiRoute } from "@/lib/api/server";
import { runHomeComponents } from "@/lib/home-components";
import { parseWorkqueuePeriod } from "@/modules/workqueue/periods";

export const dynamic = "force-dynamic";

/** Reads only, and in a POST because the components of a page do not fit into an address. */
export const POST = apiRoute(
  async ({ ctx, request }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const components = parseInput(homeComponentsSchema, body?.components);
    return {
      results: await runHomeComponents(ctx, components, parseWorkqueuePeriod(body?.period)),
    };
  },
  { permission: { memberOnly: "Each component is read with the rights of the person who asks." } },
);
