import { ValidationError } from "@crm/core/errors";
import { TERRITORY_LIMITS } from "@crm/core/records/territories";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

const ids = z.array(z.string().min(1).max(100));
const change = z.strictObject({
  ids: ids.min(1).max(500),
  add: ids.max(TERRITORY_LIMITS.territories).optional(),
  remove: ids.max(TERRITORY_LIMITS.territories).optional(),
});

/** The territories a list of the module can be narrowed to or given by hand. */
export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => ({
    territories: (await getRecordService(ctx).territories?.choices(params.module)) ?? [],
  }),
  { permission: { module: "$module", action: "view" } },
);

/** Puts records in territories by hand, or takes them out: all of them or none. */
export const POST = apiRoute<{ module: string }>(
  async ({ ctx, params, request }) => {
    const { ids: records, ...territories } = await parseBody(request, change);
    const service = getRecordService(ctx).territories;
    if (!service) throw new ValidationError({ territories: ["Territory not found."] });
    await service.assign(params.module, records, territories);
    return { ids: records };
  },
  { permission: { module: "$module", action: "edit" } },
);
