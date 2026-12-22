import { apiRoute } from "@/lib/api/server";
import { listRecentItems, rememberRecentItem } from "@/server/recent-items";

export const dynamic = "force-dynamic";

/** Each user's own list; every record is read through the record access policy. */
const OWN_LIST = "Scoped to the signed-in user; records pass the record access policy.";

export const GET = apiRoute(async ({ ctx }) => ({ data: await listRecentItems(ctx) }), {
  permission: { memberOnly: OWN_LIST },
});

export const POST = apiRoute(
  async ({ ctx, request }) => {
    await rememberRecentItem(ctx, await request.json());
    return null;
  },
  { permission: { memberOnly: OWN_LIST } },
);
