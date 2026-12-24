import { apiRoute } from "@/lib/api/server";
import {
  getInventoryTemplateStore,
  listTemplateFields,
} from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, query }) => ({
    data: await listTemplateFields(ctx, query.module),
    hasLogo: await getInventoryTemplateStore(ctx).hasLogo(),
  }),
  { permission: { admin: "manageTemplates" } },
);
