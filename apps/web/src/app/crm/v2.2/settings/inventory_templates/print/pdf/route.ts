import { apiRoute } from "@/lib/api/server";
import { printPdf } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** The document of `recordId` as a file; the template counts as used. */
export const POST = apiRoute(
  async ({ ctx, request }) => printPdf(ctx, await readMailJson(request)),
  {
    permission: {
      memberOnly: "The service asks for Print View of the module and for the record itself.",
    },
  },
);
