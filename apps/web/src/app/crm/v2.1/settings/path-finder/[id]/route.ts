import {
  assertPathFinderAdmin,
  endPathFinder,
  finderSaveSchema,
  invalidatePathFinder,
  savePathFinder,
  validateFinder,
} from "@crm/core/path-finder";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { pathFinderModules } from "@/lib/path-finder";

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    await assertPathFinderAdmin(ctx);
    const input = await parseBody(request, finderSaveSchema);
    const modules = await pathFinderModules(
      ctx,
      input.stages.flatMap(({ touchpoints }) => touchpoints.map(({ module }) => module)),
    );
    validateFinder(input, modules);
    return { finder: await savePathFinder(ctx, params.id, input, invalidatePathFinder) };
  },
  { permission: { admin: "manageJourneys" } },
);

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await endPathFinder(ctx, params.id, "deactivate", invalidatePathFinder);
    return null;
  },
  { permission: { admin: "manageJourneys" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await endPathFinder(ctx, params.id, "delete", invalidatePathFinder);
    return null;
  },
  { permission: { admin: "manageJourneys" } },
);
