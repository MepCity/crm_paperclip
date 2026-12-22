import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ itemId: string }>(
  async ({ ctx, params }) => ({ data: await getDocumentStore(ctx).listShares(params.itemId) }),
  { permission: { feature: "documents", action: "view" } },
);

const input = z.object({
  shares: z.array(
    z.object({
      type: z.enum(["user", "role"]),
      id: z.string(),
      level: z.enum(["view", "edit", "admin"]),
    }),
  ),
});

export const PUT = apiRoute<{ itemId: string }>(
  async ({ ctx, params, request }) => ({
    data: await getDocumentStore(ctx).setShares(
      params.itemId,
      (await parseBody(request, input)).shares,
    ),
  }),
  { permission: { feature: "documents", action: "view" } },
);
