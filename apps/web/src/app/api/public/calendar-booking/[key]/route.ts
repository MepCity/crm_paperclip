import { readBoundedBody } from "@crm/core";
import { BookingError, handlePublicBooking } from "@crm/core/calendar-booking";
import { bookingRequest } from "@crm/core/calendar-booking/model";
import { getClientIp, isSameOrigin } from "@crm/core/webforms";
import { exemptRoute } from "@/lib/access/route-permission";
import { webformAutomation } from "@/lib/automation";

const headers = { "Cache-Control": "no-store, max-age=0" };
const status = {
  invalid: 422,
  unavailable: 404,
  expired: 410,
  limit: 409,
  slot: 409,
  duplicate: 409,
  rate: 429,
};

export const POST = exemptRoute(
  "public",
  "Calendar booking uses the public form key and scoped render token",
  async (request: Request, { params }: { params: Promise<{ key: string }> }) => {
    const origin = request.headers.get("origin");
    const appOrigin = process.env.APP_URL ?? request.url;
    if (!origin || !isSameOrigin(origin, appOrigin))
      return Response.json({ error: "unavailable" }, { status: 404, headers });
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return Response.json({ error: "invalid" }, { status: 415, headers });
    const body = await readBoundedBody(request, 32 * 1024);
    if (body === null) return Response.json({ error: "invalid" }, { status: 413, headers });
    let candidate: unknown;
    try {
      candidate = JSON.parse(body);
    } catch {
      return Response.json({ error: "invalid" }, { status: 422, headers });
    }
    const parsed = bookingRequest.safeParse(candidate);
    if (!parsed.success)
      return Response.json(
        { error: "invalid", field: parsed.error.issues[0]?.path[0] },
        { status: 422, headers },
      );
    try {
      const { key } = await params;
      return Response.json(
        await handlePublicBooking(key, parsed.data, getClientIp(request), webformAutomation),
        { headers },
      );
    } catch (error) {
      if (error instanceof BookingError)
        return Response.json(
          { error: error.code, field: error.field, redirect: error.redirect },
          {
            status: status[error.code],
            headers: error.code === "rate" ? { ...headers, "Retry-After": "60" } : headers,
          },
        );
      console.error(
        "Calendar booking request failed",
        error instanceof Error ? error.name : "Error",
      );
      return Response.json({ error: "invalid" }, { status: 500, headers });
    }
  },
);
