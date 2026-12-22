import { ValidationError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { getDraftStore } from "@/server/mail/drafts";

export const dynamic = "force-dynamic";

/** The author's drafts; `module` and `record` together keep those written for one record. */
export const GET = apiRoute(
  async ({ ctx, query }) => {
    const { module, record } = query;
    if (!module !== !record) throw new ValidationError({ record: ["Send module and record."] });
    return {
      data: await getDraftStore(ctx).list(module && record ? { module, id: record } : undefined),
    };
  },
  { permission: { memberOnly: "Drafts are personal; the draft store returns the author's own." } },
);
