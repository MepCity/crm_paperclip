import { apiRoute } from "@/lib/api/server";
import { getMacroRun, stopMacroRun } from "@/server/macros/service";

export const dynamic = "force-dynamic";
const own = { memberOnly: "The service answers 404 for a run of somebody else." } as const;

export const GET = apiRoute<{ runId: string }>(
  async ({ ctx, params }) => ({ data: await getMacroRun(ctx, params.runId) }),
  { permission: own },
);

/** Stops it: what was done stays, the other records are left alone. */
export const DELETE = apiRoute<{ runId: string }>(
  async ({ ctx, params }) => ({ data: await stopMacroRun(ctx, params.runId) }),
  { permission: own },
);
