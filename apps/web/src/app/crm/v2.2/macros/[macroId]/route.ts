import { apiRoute } from "@/lib/api/server";
import { getMacro, removeMacro, updateMacro } from "@/server/macros/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";
const ofItsPeople = {
  memberOnly: "The service answers 404 for a macro of somebody else that is not shared.",
} as const;

export const GET = apiRoute<{ macroId: string }>(
  async ({ ctx, params }) => ({ data: await getMacro(ctx, params.macroId) }),
  { permission: ofItsPeople },
);

/** Its creator alone may. */
export const PUT = apiRoute<{ macroId: string }>(
  async ({ ctx, params, request }) => {
    await updateMacro(ctx, params.macroId, await readMailJson(request));
    return { data: null };
  },
  { permission: ofItsPeople },
);

/** Its creator, or an administrator once the creator has left. */
export const DELETE = apiRoute<{ macroId: string }>(
  async ({ ctx, params }) => {
    await removeMacro(ctx, params.macroId);
    return { data: null };
  },
  { permission: ofItsPeople },
);
