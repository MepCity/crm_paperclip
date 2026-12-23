import { type NextRequest, NextResponse } from "next/server";
import { REQUESTED_PATH_HEADER } from "@/lib/requested-path";

/**
 * Tells the CRM pages their own address, which server components cannot read. A visitor without a
 * session is then sent to sign-in with the page they wanted, not with the home page. A value sent
 * by the caller is always replaced.
 */
export function proxy(request: NextRequest) {
  const url = new URL(request.nextUrl.pathname + request.nextUrl.search, request.nextUrl.origin);
  // The router's own marker of a client-side navigation.
  url.searchParams.delete("_rsc");
  const headers = new Headers(request.headers);
  headers.set(REQUESTED_PATH_HEADER, `${url.pathname}${url.search}`);
  return NextResponse.next({ request: { headers } });
}

// The data routes under /crm/v… answer 401 themselves.
export const config = { matcher: ["/crm/((?!v[0-9]+[./]).*)"] };
