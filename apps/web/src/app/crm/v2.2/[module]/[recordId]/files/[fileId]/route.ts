import { apiRoute } from "@/lib/api/server";
import { readRecordFile } from "@/server/record-files";

export const dynamic = "force-dynamic";

/** A file that a field of the record holds; always answered as a download. */
export const GET = apiRoute<{ module: string; recordId: string; fileId: string }>(
  async ({ ctx, params }) => readRecordFile(ctx, params.module, params.recordId, params.fileId),
  { permission: { module: "$module", action: "view" } },
);
