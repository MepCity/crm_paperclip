import { createPathFinder, finderNameSchema } from "@crm/core/path-finder";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    finder: await createPathFinder(ctx, await parseBody(request, finderNameSchema)),
  }),
  { permission: { admin: "manageJourneys" } },
);
