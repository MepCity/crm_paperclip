import { apiRoute } from "@/lib/api/server";
import { stickyNotes } from "@/server/sticky-notes";

export const dynamic = "force-dynamic";

const OWN_NOTES = "Personal notes; every statement names the signed-in user.";

export const PATCH = apiRoute<{ noteId: string }>(
  async ({ ctx, params, request }) =>
    stickyNotes.change(ctx, params.noteId, await request.json().catch(() => null)),
  { permission: { memberOnly: OWN_NOTES } },
);

export const DELETE = apiRoute<{ noteId: string }>(
  async ({ ctx, params }) => {
    await stickyNotes.remove(ctx, params.noteId);
    return null;
  },
  { permission: { memberOnly: OWN_NOTES } },
);
