import { apiRoute } from "@/lib/api/server";
import { createMacro, listMacros } from "@/server/macros/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** The macros of `?module=` the person may run, and whether they may make one. */
export const GET = apiRoute(({ ctx, query }) => listMacros(ctx, query.module ?? ""), {
  permission: { module: "$module", action: "view" },
});

export const POST = apiRoute(
  async ({ ctx, query, request }) => ({
    data: await createMacro(ctx, query.module ?? "", await readMailJson(request)),
  }),
  // The service also asks for mass e-mail where the module has it.
  {
    permission: {
      allOf: [
        { moduleList: "massUpdate", module: "$module" },
        { module: "Tasks", action: "create" },
      ],
    },
  },
);
