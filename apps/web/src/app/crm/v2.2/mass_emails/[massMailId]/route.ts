import { apiRoute } from "@/lib/api/server";
import { readMailJson } from "@/server/mail/write";
import { changeMassMail, getMassMail, removeMassMail } from "@/server/mass-mail/service";

export const dynamic = "force-dynamic";
const ofItsModule = {
  memberOnly: "The service answers 404 without the mass e-mail permission of its module.",
} as const;

export const GET = apiRoute<{ massMailId: string }>(
  async ({ ctx, params }) => ({ data: await getMassMail(ctx, params.massMailId) }),
  { permission: ofItsModule },
);

/** Body: `{ action: "stop" | "start" }` or `{ scheduledAt }`. Its creator alone may. */
export const PATCH = apiRoute<{ massMailId: string }>(
  async ({ ctx, params, request }) => ({
    data: await changeMassMail(ctx, params.massMailId, await readMailJson(request)),
  }),
  { permission: ofItsModule },
);

export const DELETE = apiRoute<{ massMailId: string }>(
  async ({ ctx, params }) => {
    await removeMassMail(ctx, params.massMailId);
    return { data: null };
  },
  { permission: ofItsModule },
);
