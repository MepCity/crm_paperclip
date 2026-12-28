import { ValidationError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { pagingNumber } from "@/lib/api/wire/paging";
import { getSubmissionReview } from "@/lib/webforms";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, query }) => {
    const state = query.state ?? "waiting";
    if (state !== "waiting" && state !== "decided")
      throw new ValidationError({ state: ["Choose waiting or decided."] });
    const kind = query.kind;
    if (kind !== undefined && kind !== "unique" && kind !== "duplicate")
      throw new ValidationError({ kind: ["Choose unique or duplicate."] });
    return getSubmissionReview().list(ctx, {
      module: query.module,
      formId: query.form_id,
      state,
      ...(kind ? { kind } : {}),
      ...(query.owner_id ? { ownerId: query.owner_id } : {}),
      page: pagingNumber(query.page, 1),
      perPage: pagingNumber(query.per_page, 20),
      notice: query.notice === "1",
    });
  },
  {
    permission: {
      memberOnly:
        "The service returns only submissions of modules and owners the member can read, or all for webform managers.",
    },
  },
);
