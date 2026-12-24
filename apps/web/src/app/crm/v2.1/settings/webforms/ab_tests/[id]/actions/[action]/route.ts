import { NotFoundError } from "@crm/core";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getAbTests } from "@/lib/webforms";

export const dynamic = "force-dynamic";

const published = z.object({ variantId: z.string().uuid() });

export const POST = apiRoute<{ id: string; action: string }>(
  async ({ ctx, params: { id, action }, request }) => {
    const tests = getAbTests();
    switch (action) {
      case "start":
      case "pause":
      case "resume":
      case "stop":
        return { test: await tests[action](ctx, id) };
      case "publish":
        return {
          test: await tests.launch(ctx, id, (await parseBody(request, published)).variantId),
        };
      default:
        throw new NotFoundError();
    }
  },
  { permission: { admin: "manageWebforms" } },
);
