import { UnsubscribeLinkStore } from "@crm/core/mail/unsubscribe-links";
import { apiRoute } from "@/lib/api/server";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

/** Body: the whole link and the `revision` it was made from. */
export const PATCH = apiRoute<{ linkId: string }>(
  async ({ ctx, params, request }) => ({
    data: await new UnsubscribeLinkStore(ctx).update(params.linkId, await readMailJson(request)),
  }),
  { permission: { admin: "emailSettings" } },
);

export const DELETE = apiRoute<{ linkId: string }>(
  async ({ ctx, params }) => {
    await new UnsubscribeLinkStore(ctx).remove(params.linkId);
    return { data: null };
  },
  { permission: { admin: "emailSettings" } },
);
