import { visitLimit } from "@crm/core/mcp/limits";
import { schemaGate } from "@crm/core/schema-gate";
import { type NextRequest, NextResponse } from "next/server";
import { REQUESTED_PATH_HEADER } from "@/lib/requested-path";
import { maintenanceResponse, tooManyResponse } from "@/server/maintenance";

/**
 * Refuses everything while the database lacks migrations of this version, and AI clients that send
 * people to the consent page without end (ADR 0062).
 *
 * Tells the CRM pages their own address, which server components cannot read. A visitor without a
 * session is then sent to sign-in with the page they wanted, not with the home page. A value sent
 * by the caller is always replaced.
 */
export async function proxy(request: NextRequest) {
  if ((await schemaGate().state()) !== "ready") return maintenanceResponse(request);
  if (request.nextUrl.pathname === "/oauth/authorize") {
    const wait = visitLimit("authorize", request.headers);
    if (wait) return tooManyResponse(wait);
  }
  const url = new URL(request.nextUrl.pathname + request.nextUrl.search, request.nextUrl.origin);
  // The router's own marker of a client-side navigation.
  url.searchParams.delete("_rsc");
  const headers = new Headers(request.headers);
  headers.set(REQUESTED_PATH_HEADER, `${url.pathname}${url.search}`);
  return NextResponse.next({ request: { headers } });
}

// Not the MCP servers and the data routes under /crm/v…: the proxy would cut their uploads off at
// 10 MB, so they ask the gate themselves. The health address reports the state on its own.
export const config = { matcher: ["/((?!_next/|favicon.ico|api/health|mcp/|crm/v[0-9]+[./]).*)"] };
