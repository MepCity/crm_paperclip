import { apiRoute } from "@/lib/api/server";
import { macroChoices } from "@/server/macros/service";

export const dynamic = "force-dynamic";

/** Fields, templates and people the form for a macro of `?module=` offers. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await macroChoices(ctx, query.module ?? "") }),
  {
    permission: {
      allOf: [
        { moduleList: "massUpdate", module: "$module" },
        { module: "Tasks", action: "create" },
      ],
    },
  },
);
