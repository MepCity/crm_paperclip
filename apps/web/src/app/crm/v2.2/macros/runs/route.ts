import { apiRoute } from "@/lib/api/server";
import { listMacroRuns } from "@/server/macros/service";

export const dynamic = "force-dynamic";

/** The person's own latest runs in `?module=`. */
export const GET = apiRoute(({ ctx, query }) => listMacroRuns(ctx, query.module ?? ""), {
  permission: { module: "$module", action: "view" },
});
