import { sameGroup } from "@crm/core/automation";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { pagingNumber } from "@/lib/api/wire/paging";
import { getRecordLinks } from "@/lib/records";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };
const reference = z.object({ module: z.string().max(100), id: z.string().min(1).max(100) });
const connectSchema = z.object({ records: z.array(reference).min(1).max(500) }).strict();
const disconnectSchema = z.object({ record: reference }).strict();

/** Connections made by hand and those of connected workflows. */
export const GET = apiRoute<Params>(
  async ({ ctx, params, query }) =>
    getRecordLinks(ctx).connections(
      params.module,
      params.recordId,
      { page: pagingNumber(query.page, 1), perPage: pagingNumber(query.per_page, 10) },
      await sameGroup(ctx.orgId, params.module, params.recordId),
    ),
  { permission: { module: "$module", action: "view" } },
);

export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { records } = await parseBody(request, connectSchema);
    return { added: await getRecordLinks(ctx).connect(params.module, params.recordId, records) };
  },
  { permission: { module: "$module", action: "edit" } },
);

export const DELETE = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { record } = await parseBody(request, disconnectSchema);
    await getRecordLinks(ctx).disconnect(params.module, params.recordId, record);
    return null;
  },
  { permission: { module: "$module", action: "edit" } },
);
