import { apiRoute } from "@/lib/api/server";
import { readDraftFile } from "@/server/record-files";

export const dynamic = "force-dynamic";

/** A file that only the draft holds so far; always answered as a download. */
export const GET = apiRoute<{ draftId: string; fileId: string }>(
  async ({ ctx, params }) => readDraftFile(ctx, params.draftId, params.fileId),
  { permission: { memberOnly: "A draft belongs to the person who writes it." } },
);
