import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { sortOf } from "@/lib/api/wire/operations";
import { pagingNumber } from "@/lib/api/wire/paging";
import { getRecordLinks } from "@/lib/records";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string; related: string };
const idsSchema = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(500) }).strict();
// "view" for changes too: changing a relation needs edit on the record that holds it, which can be either end; the
// service checks both records (404 for a hidden one, 403 without edit).

export const GET = apiRoute<Params>(
  async ({ ctx, params, query }) =>
    getRecordLinks(ctx).list(params.module, params.recordId, params.related, {
      page: pagingNumber(query.page, 1),
      perPage: pagingNumber(query.per_page, 10),
      search: query.search,
      sort: sortOf({ query }),
    }),
  { permission: { module: "$module", action: "view" } },
);

export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { ids } = await parseBody(request, idsSchema);
    const added = await getRecordLinks(ctx).add(
      params.module,
      params.recordId,
      params.related,
      ids,
    );
    return { added };
  },
  { permission: { module: "$module", action: "view" } },
);

export const DELETE = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { ids } = await parseBody(request, idsSchema);
    await getRecordLinks(ctx).remove(params.module, params.recordId, params.related, ids);
    return null;
  },
  { permission: { module: "$module", action: "view" } },
);
