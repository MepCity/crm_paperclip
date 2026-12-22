import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ itemId: string }>(
  async ({ ctx, params }) => ({ data: [await getDocumentStore(ctx).getItem(params.itemId)] }),
  { permission: { feature: "documents", action: "view" } },
);

const change = z.union([
  z.strictObject({ name: z.string() }),
  z.strictObject({ parentId: z.string() }),
]);

/** Renames or moves the item, one at a time. */
export const PATCH = apiRoute<{ itemId: string }>(
  async ({ ctx, params, request }) => {
    const store = getDocumentStore(ctx);
    const input = await parseBody(request, change);
    return {
      data: [
        "name" in input
          ? await store.rename(params.itemId, input.name)
          : await store.move(params.itemId, input.parentId),
      ],
    };
  },
  { permission: { feature: "documents", action: "view" } },
);

/** Moves the item to Trash; `permanent=true` deletes it from Trash for good. */
export const DELETE = apiRoute<{ itemId: string }>(
  async ({ ctx, params, query }) => {
    const store = getDocumentStore(ctx);
    if (query.permanent === "true") await store.deleteForever(params.itemId);
    else await store.trash(params.itemId);
    return null;
  },
  { permission: { feature: "documents", action: "view" } },
);
