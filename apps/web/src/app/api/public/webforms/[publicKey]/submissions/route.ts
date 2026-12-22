import { readBoundedBody } from "@crm/core";
import { getClientIp, isSameOrigin, resolvePublicForm, submitWebform } from "@crm/core/webforms";
import { translator } from "@/i18n/catalogs";
import { exemptRoute } from "@/lib/access/route-permission";
import { webformAutomation } from "@/lib/automation";
import { visitorLanguage } from "@/lib/public-language";
import {
  localizeIssues,
  renderNotFoundHtml,
  renderRateLimitHtml,
  renderThankYouHtml,
  renderValidationErrorHtml,
} from "@/lib/webform-public-html";
import { submittedJsonFields } from "@/lib/webform-submission-body";

export const dynamic = "force-dynamic";

const MAX_PAYLOAD_BYTES = 32 * 1024; // 32 KB

function getAppPublicOrigin(request?: Request): string {
  if (process.env.APP_URL) {
    try {
      return new URL(process.env.APP_URL).origin.toLowerCase();
    } catch {
      // ignore
    }
  }
  if (request) {
    try {
      return new URL(request.url).origin.toLowerCase();
    } catch {
      // ignore
    }
  }
  return "http://127.0.0.1:3000";
}

/** A multi-select sends its name once per chosen option. */
function add(data: Record<string, unknown>, key: string, value: string): void {
  if (!Object.hasOwn(data, key)) data[key] = value;
  else data[key] = [data[key], value].flat();
}

function getCorsHeaders(
  request: Request,
  restrictLocations: boolean,
  allowedLocations: { origin: string }[],
): Headers {
  const headers = new Headers();
  const origin = request.headers.get("origin");

  if (!origin) {
    return headers;
  }

  const isAllowed =
    !restrictLocations ||
    allowedLocations.some((l) => l.origin.toLowerCase() === origin.toLowerCase());

  if (isAllowed) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Accept");
    headers.set("Access-Control-Max-Age", "86400");
  }

  return headers;
}

export const OPTIONS = exemptRoute(
  "public",
  "Webform submission CORS preflight",
  async (
    request: Request,
    { params }: { params: Promise<{ publicKey: string }> },
  ): Promise<Response> => {
    const { publicKey } = await params;
    const resolved = await resolvePublicForm(publicKey);
    if (!resolved) {
      return new Response(null, { status: 404 });
    }

    const headers = getCorsHeaders(
      request,
      resolved.version.settings.restrictLocations,
      resolved.locations,
    );

    if (
      resolved.version.settings.restrictLocations &&
      !headers.has("Access-Control-Allow-Origin")
    ) {
      return new Response(null, { status: 403 });
    }

    return new Response(null, { status: 204, headers });
  },
);

export const POST = exemptRoute(
  "public",
  "Webform submission ingestion",
  async (
    request: Request,
    { params }: { params: Promise<{ publicKey: string }> },
  ): Promise<Response> => {
    const { publicKey } = await params;

    // 1. Content-Length check
    const contentLength = request.headers.get("content-length");
    if (contentLength && Number.parseInt(contentLength, 10) > MAX_PAYLOAD_BYTES) {
      return new Response("Payload Too Large", { status: 413 });
    }

    // 2. Parse body (byte cap enforced while streaming, before any parsing)
    const contentType = request.headers.get("content-type") || "";
    let data: Record<string, unknown> = {};
    const rawText = await readBoundedBody(request, MAX_PAYLOAD_BYTES);
    if (rawText === null) {
      return new Response("Payload Too Large", { status: 413 });
    }

    if (contentType.includes("application/json")) {
      const fields = submittedJsonFields(rawText);
      if (!fields) return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
      data = fields;
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const searchParams = new URLSearchParams(rawText);
      for (const [key, value] of searchParams.entries()) {
        add(data, key, value);
      }
    } else if (contentType.includes("multipart/form-data")) {
      try {
        // Re-wrap the already bounded bytes so the multipart parser never sees an unbounded stream.
        const formData = await new Request(request.url, {
          method: "POST",
          headers: { "content-type": contentType },
          body: rawText,
        }).formData();
        for (const [key, value] of formData.entries()) {
          if (typeof value === "string") {
            add(data, key, value);
          }
        }
      } catch {
        return new Response("Payload Too Large or Malformed", { status: 413 });
      }
    } else {
      // Default to text / json attempt
      const fields = submittedJsonFields(rawText);
      if (fields) data = fields;
      else {
        const searchParams = new URLSearchParams(rawText);
        for (const [key, value] of searchParams.entries()) {
          add(data, key, value);
        }
      }
    }

    const ip = getClientIp(request);
    const appOrigin = getAppPublicOrigin(request);
    const origin = request.headers.get("origin");
    const referer = request.headers.get("referer");
    const language = visitorLanguage(request.headers.get("accept-language"));

    // Origin header takes precedence: if Origin is present, it must match appOrigin to be considered hosted.
    let isHostedRoute = false;
    const originMatchesApp = origin ? isSameOrigin(origin, appOrigin) : true;

    if (originMatchesApp && referer) {
      try {
        const refUrl = new URL(referer);
        if (
          isSameOrigin(refUrl.origin, appOrigin) &&
          refUrl.pathname.startsWith(`/f/${publicKey}`)
        ) {
          isHostedRoute = true;
        }
      } catch {
        // ignore malformed referer
      }
    }

    // Call ingestion pipeline
    let result: Awaited<ReturnType<typeof submitWebform>>;
    try {
      result = await submitWebform({
        publicKey,
        data,
        origin,
        referer,
        isHostedRoute,
        appOrigin,
        ip,
        automation: webformAutomation,
      });
    } catch (err) {
      if (
        (typeof err === "object" && err !== null && "fieldErrors" in err) ||
        (err instanceof Error &&
          (err.name === "ValidationError" || err.message.toLowerCase().includes("validation")))
      ) {
        const errors = (err as { fieldErrors?: Record<string, string[]> }).fieldErrors ?? {
          form: [
            (err as Error).message || translator(language)("publicPages.webform.validationFailed"),
          ],
        };
        const isJson =
          request.headers.get("accept")?.includes("application/json") ||
          contentType.includes("application/json");
        if (isJson) {
          return Response.json({ error: "Validation failed", errors }, { status: 422 });
        }
        return new Response(renderValidationErrorHtml(errors, language), {
          status: 422,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      throw err;
    }

    // Form lookup for CORS headers
    const resolved = await resolvePublicForm(publicKey);
    const corsHeaders = resolved
      ? getCorsHeaders(request, resolved.version.settings.restrictLocations, resolved.locations)
      : new Headers();

    const isJsonClient =
      request.headers.get("accept")?.includes("application/json") ||
      contentType.includes("application/json");

    if (result.outcome === "rate_limited") {
      corsHeaders.set("Retry-After", "60");
      if (isJsonClient) {
        return Response.json(
          { error: "Rate limit exceeded" },
          { status: 429, headers: corsHeaders },
        );
      }
      return new Response(renderRateLimitHtml(language), {
        status: 429,
        headers: {
          ...Object.fromEntries(corsHeaders.entries()),
          "Content-Type": "text/html; charset=utf-8",
          "Retry-After": "60",
        },
      });
    }

    if (result.outcome === "unavailable" || result.outcome === "rejected_location") {
      if (isJsonClient) {
        return Response.json({ error: "Form unavailable" }, { status: 404, headers: corsHeaders });
      }
      return new Response(renderNotFoundHtml(language), {
        status: 404,
        headers: {
          ...Object.fromEntries(corsHeaders.entries()),
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    if (result.outcome === "invalid") {
      // Core issues are language-neutral; word them in the visitor's language.
      const errors = result.issues?.length
        ? localizeIssues(result.issues, language)
        : result.errors;
      if (isJsonClient) {
        return Response.json(
          { error: "Validation failed", errors },
          { status: 422, headers: corsHeaders },
        );
      }
      return new Response(renderValidationErrorHtml(errors, language), {
        status: 422,
        headers: {
          ...Object.fromEntries(corsHeaders.entries()),
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    // Success / Accepted / Spam / Pending outcomes
    if (isJsonClient) {
      return Response.json(
        { success: true, acknowledgement: result.acknowledgement },
        { status: 200, headers: corsHeaders },
      );
    }

    // Standard HTML form POST
    if (result.acknowledgement?.kind === "redirect" && result.acknowledgement.url) {
      return Response.redirect(result.acknowledgement.url, 303);
    }

    const thankYouText =
      result.acknowledgement?.kind === "message" ? result.acknowledgement.text : undefined;

    return new Response(renderThankYouHtml(thankYouText, language), {
      status: 200,
      headers: {
        ...Object.fromEntries(corsHeaders.entries()),
        "Content-Type": "text/html; charset=utf-8",
      },
    });
  },
);
