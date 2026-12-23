import { apiRoute } from "@/lib/api/server";
import { jsonBody } from "@/server/access/route";
import { openComponent } from "@/server/ui-components/run";

export const dynamic = "force-dynamic";

/** The published component behind a place or a button, with the values of its variables. */
export const POST = apiRoute(
  async ({ ctx, request }) =>
    openComponent(ctx, await jsonBody(request, ["from", "record_id", "record_ids", "form"])),
  {
    permission: {
      memberOnly: "The component service checks the place, the button and the record.",
    },
  },
);
