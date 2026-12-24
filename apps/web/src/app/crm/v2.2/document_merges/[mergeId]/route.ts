import { apiRoute } from "@/lib/api/server";
import { documentMerges } from "@/server/document-merges/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ mergeId: string }>(
  async ({ ctx, params }) => ({ data: await documentMerges.get(ctx, params.mergeId) }),
  { permission: { memberOnly: "Only the person who started a merge finds it." } },
);
