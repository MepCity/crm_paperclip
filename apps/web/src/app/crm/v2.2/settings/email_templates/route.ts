import { apiRoute } from "@/lib/api/server";
import { getTemplateStore } from "@/server/mail/templates";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Everyone who writes a message can choose a template; the store returns the visible ones. */
export const GET = apiRoute(
  async ({ ctx }) => {
    const store = getTemplateStore(ctx);
    const [data, folders] = await Promise.all([store.list(), store.listFolders()]);
    return { data, folders };
  },
  { permission: { memberOnly: "The template store returns only templates the member can see." } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    data: await getTemplateStore(ctx).create(await readMailJson(request)),
  }),
  { permission: { admin: "manageTemplates" } },
);
