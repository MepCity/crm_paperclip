import { saveAbTestSchema } from "@crm/core/webforms";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getAbTests } from "@/lib/webforms";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ test: await getAbTests().get(ctx, params.id) }),
  { permission: { admin: "manageWebforms" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => ({
    test: await getAbTests().save(ctx, params.id, await parseBody(request, saveAbTestSchema)),
  }),
  { permission: { admin: "manageWebforms" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await getAbTests().remove(ctx, params.id);
    return { ok: true };
  },
  { permission: { admin: "manageWebforms" } },
);
