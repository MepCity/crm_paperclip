import { apiRoute } from "@/lib/api/server";
import { getSubmissionReview } from "@/lib/webforms";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => getSubmissionReview().get(ctx, params.id),
  {
    permission: {
      memberOnly: "The service answers 404 for a submission the member could not read as a record.",
    },
  },
);
