import { apiRoute } from "@/lib/api/server";
import { getKioskRunner } from "@/lib/kiosks";

export const dynamic = "force-dynamic";

/** Kiosks the person can open from the home page, or from the records of `module`. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({
    items: await getKioskRunner().offered(
      ctx,
      query.module ? { kind: "record", module: query.module } : { kind: "home" },
    ),
  }),
  { permission: { memberOnly: "Lists only what the person's profile opens." } },
);
