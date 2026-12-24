import { apiRoute } from "@/lib/api/server";
import { mergeFile } from "@/server/document-merges/service";

export const dynamic = "force-dynamic";

/** The finished file. A link cannot send the organization's header, so it stands in the address. */
export const GET = apiRoute<{ mergeId: string }>(
  ({ ctx, params }) => mergeFile(ctx, params.mergeId),
  {
    permission: { memberOnly: "Only the person who started a merge finds its file." },
    orgFromQuery: true,
  },
);
