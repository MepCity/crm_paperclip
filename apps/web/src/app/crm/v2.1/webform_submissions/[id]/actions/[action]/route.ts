import { NotFoundError } from "@crm/core/errors";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getSubmissionReview } from "@/lib/webforms";

export const dynamic = "force-dynamic";

const mergeSchema = z
  .object({
    recordId: z.string().min(1).max(100),
    fields: z.array(z.string().min(1).max(100)).max(500),
  })
  .strict();

export const POST = apiRoute<{ id: string; action: string }>(
  async ({ ctx, params, request }) => {
    const { action, id } = params;
    if (action === "approve" || action === "reject")
      return getSubmissionReview().decide(ctx, id, { action });
    if (action === "merge")
      return getSubmissionReview().decide(ctx, id, {
        action,
        ...(await parseBody(request, mergeSchema)),
      });
    throw new NotFoundError("Unknown action.");
  },
  {
    permission: {
      memberOnly:
        "The service checks the member's rights on the submission and on the record it changes.",
    },
  },
);
