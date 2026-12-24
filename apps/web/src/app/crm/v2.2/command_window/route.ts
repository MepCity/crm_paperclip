import { apiRoute } from "@/lib/api/server";
import { getCommandWindow } from "@/lib/client-code";

export const dynamic = "force-dynamic";

const OWN_WINDOW = "What the signed-in user keeps for the window; commands are for everybody.";

export const GET = apiRoute(async ({ ctx }) => getCommandWindow().read(ctx), {
  permission: { memberOnly: OWN_WINDOW },
});

export const PATCH = apiRoute(
  async ({ ctx, request }) => {
    await getCommandWindow().change(ctx, await request.json().catch(() => null));
    return null;
  },
  { permission: { memberOnly: OWN_WINDOW } },
);
