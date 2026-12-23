import { computeClientHash, getClientIp } from "@crm/core";
import { answerPublicPage, publicPage } from "@crm/core/compliance";
import { exemptRoute } from "@/lib/access/route-permission";
import { complianceMessage, compliancePage } from "@/lib/compliance-public-html";
import { visitorLanguage } from "@/lib/public-language";

export const dynamic = "force-dynamic";

/** More than the form can hold: two thousand letters, encoded. */
const MAX_BODY = 32_768;

const page = (html: string, status = 200) =>
  new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });

type Context = { params: Promise<{ token: string }> };

/** Opening the page answers nothing, so a mail scanner that follows the link does no harm. */
export const GET = exemptRoute(
  "public",
  "Page where a person answers a request for consent or sends a request about their data",
  async (request: Request, { params }: Context): Promise<Response> => {
    const language = visitorLanguage(request.headers.get("accept-language"));
    const open = await publicPage((await params).token, computeClientHash(getClientIp(request)));
    // One answer for every link that opens nothing, whatever the reason.
    return open ? page(compliancePage(open)) : page(complianceMessage(language, "closed"), 404);
  },
);

export const POST = exemptRoute(
  "public",
  "Answer of that page, taken once",
  async (request: Request, { params }: Context): Promise<Response> => {
    const language = visitorLanguage(request.headers.get("accept-language"));
    const { token } = await params;
    const open = await publicPage(token, computeClientHash(getClientIp(request)));
    if (!open) return page(complianceMessage(language, "closed"), 404);
    const body = await request.text();
    if (body.length > MAX_BODY) return page(complianceMessage(open.language, "failed"), 413);
    const form = new URLSearchParams(body);
    const answer = form.get("answer");
    if (open.purpose === "consent" && answer !== "agree" && answer !== "refuse")
      return page(compliancePage(open, "choose"), 400);
    if (open.purpose === "request" && !form.getAll("type").length)
      return page(compliancePage(open, "choose"), 400);
    const taken = await answerPublicPage(
      token,
      open.purpose === "consent"
        ? { agree: answer === "agree", channels: form.getAll("channel") }
        : { types: form.getAll("type"), note: form.get("note") ?? "" },
    );
    return taken
      ? page(
          complianceMessage(
            open.language,
            open.purpose === "request" ? "sent" : answer === "agree" ? "agreed" : "refused",
          ),
        )
      : page(complianceMessage(open.language, "closed"), 404);
  },
);
