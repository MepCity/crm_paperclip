import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getDocumentStore, listDocumentFolders } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ ctx }) => ({ data: await listDocumentFolders(ctx) }), {
  permission: { feature: "documents", action: "view" },
});

const input = z.object({ name: z.string(), parentId: z.string().nullable().default(null) });

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    data: [await getDocumentStore(ctx).createFolder(await parseBody(request, input))],
  }),
  { permission: { feature: "documents", action: "view" } },
);
