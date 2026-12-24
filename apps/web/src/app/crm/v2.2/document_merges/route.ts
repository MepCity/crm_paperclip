import { apiRoute } from "@/lib/api/server";
import { documentMerges } from "@/server/document-merges/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Fills a template of mail merge with the given records; a long one goes on in the background. */
export const POST = apiRoute(
  async ({ ctx, request }) => ({
    data: await documentMerges.start(ctx, await readMailJson(request)),
  }),
  {
    permission: {
      memberOnly:
        "The service asks for Print View, Export for several records, and for each record itself.",
    },
  },
);
