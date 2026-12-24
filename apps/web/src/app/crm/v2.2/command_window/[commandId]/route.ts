import { apiRoute } from "@/lib/api/server";
import { getClientScripts, getCommandWindow } from "@/lib/client-code";

export const dynamic = "force-dynamic";

/** The code of a command, for the page that runs it. */
export const GET = apiRoute<{ commandId: string }>(
  async ({ ctx, params }) => getClientScripts().command(ctx, params.commandId),
  {
    permission: { memberOnly: "A command is for everybody; its requests are checked one by one." },
  },
);

/** The keys the signed-in user gives to the command. */
export const PUT = apiRoute<{ commandId: string }>(
  async ({ ctx, params, request }) => ({
    keys: await getCommandWindow().setKeys(
      ctx,
      params.commandId,
      await request.json().catch(() => null),
    ),
  }),
  { permission: { memberOnly: "Scoped to the signed-in user." } },
);
