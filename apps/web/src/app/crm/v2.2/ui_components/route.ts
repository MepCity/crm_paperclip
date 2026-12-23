import { apiRoute } from "@/lib/api/server";
import { getUiComponents } from "@/lib/ui-components";

export const dynamic = "force-dynamic";

/** Interface components the person finds on the records of `module`. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({
    items: query.module ? await getUiComponents().onRecords(ctx, query.module) : [],
  }),
  { permission: { memberOnly: "Lists only what the person's profile opens." } },
);
