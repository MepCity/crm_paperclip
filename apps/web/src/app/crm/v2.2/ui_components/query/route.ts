import { apiRoute } from "@/lib/api/server";
import { jsonBody } from "@/server/access/route";
import { answerComponentQuery } from "@/server/ui-components/run";

export const dynamic = "force-dynamic";

/** Runs a query of an opened component with the rights of the person who looks at it. */
export const POST = apiRoute(
  async ({ ctx, request }) =>
    answerComponentQuery(ctx, await jsonBody(request, ["from", "query", "params"])),
  {
    permission: {
      memberOnly: "The component must be open to the person; the records decide the rows.",
    },
  },
);
