import { apiRoute } from "@/lib/api/server";
import { startMacro } from "@/server/macros/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Body: `{ ids }`. The worker does the actions with the rights of the person who asks. */
export const POST = apiRoute<{ macroId: string }>(
  async ({ ctx, params, request }) => ({
    data: await startMacro(ctx, params.macroId, await readMailJson(request)),
  }),
  {
    permission: {
      memberOnly: "The service answers 404 for a macro of somebody else that is not shared.",
    },
  },
);
