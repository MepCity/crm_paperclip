import { apiRoute } from "@/lib/api/server";
import { getSignals } from "@/lib/signals";

export const dynamic = "force-dynamic";

/** The picture of a signal; an image element cannot send the header with the organization. */
export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    const { type, bytes } = await getSignals().icon(ctx, params.id);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=300",
      },
    });
  },
  {
    permission: { memberOnly: "A picture next to a signal; it tells nothing about a record." },
    orgFromQuery: true,
  },
);
