import { apiRoute } from "@/lib/api/server";
import { uploadForKioskRun } from "@/server/record-files";

export const dynamic = "force-dynamic";

/** Uploads one file for a file input on the current screen of the caller's kiosk run. */
export const POST = apiRoute<{ runId: string }>(
  async ({ ctx, params, query, request }) => ({
    data: [await uploadForKioskRun(ctx, params.runId, query.input, request)],
  }),
  { permission: { memberOnly: "A run answers only to the person who started it." } },
);
