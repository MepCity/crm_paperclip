import { unavailability } from "@crm/core/calendar/unavailability";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

/** Availability is shared with colleagues; a member only ever writes their own. */
const OWN_TIMES = "Members see each other's unavailability and add or remove only their own.";

export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await unavailability.list(ctx, query.from, query.to) }),
  { permission: { memberOnly: OWN_TIMES } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({ data: await unavailability.add(ctx, await request.json()) }),
  { permission: { memberOnly: OWN_TIMES } },
);
