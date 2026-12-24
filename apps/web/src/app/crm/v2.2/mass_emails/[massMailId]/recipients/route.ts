import { apiRoute } from "@/lib/api/server";
import { listRecipients } from "@/server/mass-mail/service";

export const dynamic = "force-dynamic";

/** What became of each record; `?after=` is the `next` of the page before. */
export const GET = apiRoute<{ massMailId: string }>(
  ({ ctx, params, query }) =>
    listRecipients(ctx, params.massMailId, Number.parseInt(query.after ?? "", 10) || 0),
  {
    permission: {
      memberOnly: "The service answers 404 without the mass e-mail permission of its module.",
    },
  },
);
