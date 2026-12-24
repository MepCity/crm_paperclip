import { apiRoute } from "@/lib/api/server";
import { readMailJson } from "@/server/mail/write";
import { previewAudience } from "@/server/mass-mail/service";

export const dynamic = "force-dynamic";

/** Counts who would get a message, before one is created. Stores nothing. */
export const POST = apiRoute(
  async ({ ctx, query, request }) => ({
    data: await previewAudience(ctx, query.module ?? "", await readMailJson(request)),
  }),
  { permission: { moduleList: "massEmail", module: "$module" } },
);
