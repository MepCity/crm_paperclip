import { listNotifications } from "@crm/core/signals";
import { apiRoute } from "@/lib/api/server";
import { pageLimit } from "@/lib/api/wire/approvals";
import { signalReader } from "@/lib/signals";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, query }) =>
    listNotifications(ctx, () => signalReader(ctx), {
      cursor: query.cursor,
      limit: pageLimit(query.limit),
      kind: query.kind,
      unread: query.unread === "true",
    }),
  {
    permission: {
      memberOnly: "Scoped to the signed-in actor by the service (approvals and notifications).",
    },
  },
);
