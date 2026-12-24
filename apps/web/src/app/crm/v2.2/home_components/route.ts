import { parseInput } from "@crm/core/errors";
import { homeActivitiesSchema, homeComponentsSchema } from "@crm/core/home-pages/model";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { runHomeComponents } from "@/lib/home-components";

export const dynamic = "force-dynamic";

const listSchema = z
  .object({
    page: z.number().int().min(1).max(10_000),
    sort: z
      .object({ field: z.string().min(1).max(100), order: z.enum(["asc", "desc"]) })
      .nullable(),
  })
  .nullish();

/** Reads only, and in a POST because the components of a page do not fit into an address. */
export const POST = apiRoute(
  async ({ ctx, request }) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const components = parseInput(homeComponentsSchema, body?.components);
    const activities = parseInput(homeActivitiesSchema.pick({ period: true, columns: true }), {
      period: body?.period,
      columns: body?.columns,
    });
    const list = parseInput(listSchema, body?.list);
    return { results: await runHomeComponents(ctx, components, { activities, list }) };
  },
  { permission: { memberOnly: "Each component is read with the rights of the person who asks." } },
);
