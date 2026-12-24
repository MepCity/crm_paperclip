import { isTemplateUse } from "@crm/core/inventory-templates/model";
import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/**
 * Everyone who prints a document can choose a template; the store returns the visible ones.
 * `?use=merge` lists those of mail merge, `?module=` only those of one module.
 */
export const GET = apiRoute(
  async ({ ctx, query }) => {
    const store = getInventoryTemplateStore(ctx);
    const use = isTemplateUse(query.use) ? query.use : "document";
    const [data, folders] = await Promise.all([
      store.list(query.module || undefined, use),
      store.listFolders(use),
    ]);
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
