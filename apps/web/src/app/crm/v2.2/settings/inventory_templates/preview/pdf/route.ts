import { apiRoute } from "@/lib/api/server";
import { previewPdf } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** An unsaved template with a real record (`recordId` of the body); the record service decides what the reader sees. */
export const POST = apiRoute(
  async ({ ctx, request }) => previewPdf(ctx, await readMailJson(request)),
  { permission: { admin: "manageTemplates" } },
);
