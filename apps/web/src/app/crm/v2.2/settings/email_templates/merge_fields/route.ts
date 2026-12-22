import { apiRoute } from "@/lib/api/server";
import { listMergeFields } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await listMergeFields(ctx, query.module ?? "") }),
  { permission: { admin: "manageTemplates" } },
);
