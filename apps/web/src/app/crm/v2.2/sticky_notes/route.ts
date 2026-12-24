import { apiRoute } from "@/lib/api/server";
import { stickyNotes } from "@/server/sticky-notes";

export const dynamic = "force-dynamic";

const OWN_NOTES = "Personal notes; every statement names the signed-in user.";

export const GET = apiRoute(async ({ ctx }) => ({ notes: await stickyNotes.list(ctx) }), {
  permission: { memberOnly: OWN_NOTES },
});

export const POST = apiRoute(
  async ({ ctx, request }) => stickyNotes.create(ctx, await request.json().catch(() => null)),
  { permission: { memberOnly: OWN_NOTES } },
);
