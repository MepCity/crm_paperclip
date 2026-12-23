import { apiRoute } from "@/lib/api/server";
import { getClientScripts, takeTurn } from "@/lib/client-code";

export const dynamic = "force-dynamic";

/** The last failure of a script, for the administrators' list. */
export const POST = apiRoute<{ scriptId: string }>(
  async ({ ctx, params, request }) => {
    takeTurn(ctx);
    await getClientScripts().noteFailure(
      ctx,
      params.scriptId,
      await request.json().catch(() => null),
    );
    return null;
  },
  {
    permission: { memberOnly: "Whoever a script runs for says that it failed; only text is kept." },
  },
);
