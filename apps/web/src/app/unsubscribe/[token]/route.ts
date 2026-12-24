import { computeClientHash, getClientIp, readBoundedBody, systemOrgContext } from "@crm/core";
import { openUnsubscribePage } from "@crm/core/mail/unsubscribe-links";
import { exemptRoute } from "@/lib/access/route-permission";
import { visitorLanguage } from "@/lib/public-language";
import { unsubscribePage } from "@/lib/unsubscribe-html";
import { optOut } from "@/server/mail/opt-out";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};
const page = (html: string, status = 200) =>
  new Response(html, {
    status,
    headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
  });
const sendTo = (address: string, status: 302 | 303) =>
  new Response(null, { status, headers: { ...HEADERS, Location: address } });

type Context = { params: Promise<{ token: string }> };
const open = async (request: Request, { params }: Context) =>
  openUnsubscribePage((await params).token, computeClientHash(getClientIp(request)));

/** Opening the page changes nothing, so a mail scanner that follows the link does no harm. */
export const GET = exemptRoute(
  "public",
  "Page behind the unsubscribe link of an e-mail; it asks before anything happens",
  async (request: Request, context: Context): Promise<Response> => {
    const language = visitorLanguage(request.headers.get("accept-language"));
    const found = await open(request, context);
    // One answer for every link that opens nothing, whatever the reason.
    if (!found) return page(unsubscribePage(language, "closed"), 404);
    const { link, organization } = found;
    if (link.pageUrl) {
      // A page of the organization, which posts the token back from the form it was given.
      const address = new URL(link.pageUrl);
      address.searchParams.set("unsubscribe", (await context.params).token);
      return sendTo(address.toString(), 302);
    }
    return page(unsubscribePage(language, "ask", { organization, text: link.pageText }));
  },
);

/** The button of the page, the form on a page of the organization, or one click in a mail program. */
export const POST = exemptRoute(
  "public",
  "Takes the address of the link out of the mailings; the same answer however often it is sent",
  async (request: Request, context: Context): Promise<Response> => {
    const language = visitorLanguage(request.headers.get("accept-language"));
    const found = await open(request, context);
    if (!found) return page(unsubscribePage(language, "closed"), 404);
    const { link, linkId, organization } = found;
    // The body is not needed: the token says it all. A mail program names itself in it.
    const oneClick = (await readBoundedBody(request, 4096))?.startsWith("List-Unsubscribe=");
    try {
      await optOut(systemOrgContext(found.orgId), found.address, linkId);
    } catch (error) {
      console.error("Opt-out failed", error);
      return page(unsubscribePage(language, "failed"), 500);
    }
    if (oneClick) return new Response(null, { status: 200, headers: HEADERS });
    if (link.redirectUrl) return sendTo(link.redirectUrl, 303);
    return page(unsubscribePage(language, "done", { organization, text: link.doneText }));
  },
);
