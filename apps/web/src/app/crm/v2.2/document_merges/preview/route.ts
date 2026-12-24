import { apiRoute } from "@/lib/api/server";
import { previewMerge } from "@/server/document-merges/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async ({ ctx, request }) => ({ data: await previewMerge(ctx, await readMailJson(request)) }),
  {
    permission: {
      memberOnly:
        "The service asks for Print View, Export for several records, and for each record itself.",
    },
  },
);
