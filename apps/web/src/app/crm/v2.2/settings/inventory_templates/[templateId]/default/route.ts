import type { OrgContext } from "@crm/core";
import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore, layoutOf } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

/** The default belongs to the layout of the module that this person works with. */
async function setDefault(ctx: OrgContext, id: string, isDefault: boolean) {
  const store = getInventoryTemplateStore(ctx);
  const { module } = await store.get(id);
  await store.setDefault(id, await layoutOf(ctx, module), isDefault);
  return { data: null };
}

export const PUT = apiRoute<{ templateId: string }>(
  ({ ctx, params }) => setDefault(ctx, params.templateId, true),
  { permission: { admin: "manageTemplates" } },
);

export const DELETE = apiRoute<{ templateId: string }>(
  ({ ctx, params }) => setDefault(ctx, params.templateId, false),
  { permission: { admin: "manageTemplates" } },
);
