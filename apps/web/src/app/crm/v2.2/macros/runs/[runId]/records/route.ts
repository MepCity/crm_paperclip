import { apiRoute } from "@/lib/api/server";
import { listMacroRunRecords } from "@/server/macros/service";

export const dynamic = "force-dynamic";

/** What became of each record; `?after=` is the `next` of the page before. */
export const GET = apiRoute<{ runId: string }>(
  ({ ctx, params, query }) =>
    listMacroRunRecords(ctx, params.runId, Number.parseInt(query.after ?? "", 10) || 0),
  { permission: { memberOnly: "The service answers 404 for a run of somebody else." } },
);
