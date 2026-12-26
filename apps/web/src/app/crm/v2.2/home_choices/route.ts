import { apiRoute } from "@/lib/api/server";
import { homeChoices } from "@/lib/home-choices";

export const dynamic = "force-dynamic";

export const GET = apiRoute(({ ctx, query }) => homeChoices(ctx, query.canvas === "1"), {
  permission: { memberOnly: "Lists only what the person who asks can open." },
});
