import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { renderTemplate } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

const input = z.object({
  record: z.object({ module: z.string(), recordId: z.string().min(1).max(100) }).nullable(),
});

export const POST = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => ({
    data: await renderTemplate(ctx, params.templateId, (await parseBody(request, input)).record),
  }),
  { permission: { memberOnly: "Template store and record service check what the member sees." } },
);
