import { apiRoute } from "@/lib/api/server";
import { getKioskRunner } from "@/lib/kiosks";
import { runFor } from "@/modules/kiosks/localize";

export const dynamic = "force-dynamic";

type Params = { runId: string };
const memberOnly = "A run answers only to the person who started it.";

export const GET = apiRoute<Params>(
  async ({ ctx, params }) => runFor(ctx.userId, await getKioskRunner().view(ctx, params.runId)),
  { permission: { memberOnly } },
);

/** Answers the page the run stands at. */
export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) =>
    runFor(
      ctx.userId,
      await getKioskRunner().answer(ctx, params.runId, await request.json().catch(() => null)),
    ),
  { permission: { memberOnly } },
);

/** Leaves the run for good. */
export const DELETE = apiRoute<Params>(
  async ({ ctx, params }) => {
    await getKioskRunner().leave(ctx, params.runId);
    return null;
  },
  { permission: { memberOnly } },
);
