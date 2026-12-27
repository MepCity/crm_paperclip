import { apiRoute } from "@/lib/api/server";
import { getDraftStore, readMailDraft } from "@/server/mail/drafts";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ draftId: string }>(
  async ({ ctx, params }) => ({ data: await readMailDraft(ctx, params.draftId) }),
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);

/** Creates or replaces the draft: the compose window chooses the id, so a retry is harmless. */
export const PUT = apiRoute<{ draftId: string }>(
  async ({ ctx, params, request }) => ({
    data: await getDraftStore(ctx).save(params.draftId, await readMailJson(request)),
  }),
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);

export const DELETE = apiRoute<{ draftId: string }>(
  async ({ ctx, params }) => {
    await getDraftStore(ctx).discard(params.draftId);
    return { data: null };
  },
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);
