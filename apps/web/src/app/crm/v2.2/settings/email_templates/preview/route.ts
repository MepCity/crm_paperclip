import { apiRoute } from "@/lib/api/server";
import { previewTemplate } from "@/server/mail/templates";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Body: module, subject, bodyHtml and an optional recordId. Nothing is stored. */
export const POST = apiRoute(
  async ({ ctx, request }) => ({ data: await previewTemplate(ctx, await readMailJson(request)) }),
  { permission: { admin: "manageTemplates" } },
);
