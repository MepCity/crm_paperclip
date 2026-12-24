import { apiRoute } from "@/lib/api/server";
import { printRecord } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

/** `?module=&record=&template=`: the document filled for the print page. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({
    data: await printRecord(ctx, {
      module: query.module,
      recordId: query.record,
      templateId: query.template || null,
    }),
  }),
  {
    permission: {
      memberOnly: "The service asks for Print View of the module and for the record itself.",
    },
  },
);
