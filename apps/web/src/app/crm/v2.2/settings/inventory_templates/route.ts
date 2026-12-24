import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Everyone who prints a document can choose a template; the store returns the visible ones. */
export const GET = apiRoute(
  async ({ ctx }) => {
    const store = getInventoryTemplateStore(ctx);
    const [data, folders] = await Promise.all([store.list(), store.listFolders()]);
    return { data, folders };
  },
  { permission: { memberOnly: "The template store returns only templates the member can see." } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    data: await getInventoryTemplateStore(ctx).create(await readMailJson(request)),
  }),
  { permission: { admin: "manageTemplates" } },
);
