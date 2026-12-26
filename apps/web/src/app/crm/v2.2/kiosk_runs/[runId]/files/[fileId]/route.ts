import { apiRoute } from "@/lib/api/server";
import { readKioskRunFile } from "@/server/record-files";

export const dynamic = "force-dynamic";

/** Downloads a file held by the caller's kiosk run. */
export const GET = apiRoute<{ runId: string; fileId: string }>(
  ({ ctx, params }) => readKioskRunFile(ctx, params.runId, params.fileId),
  { permission: { memberOnly: "A run answers only to the person who started it." } },
);
