import { readBoundedBody } from "@crm/core";
import {
  type IssuedTokens,
  MCP_SCOPES,
  mcpServerPath,
  registerClient,
  revokeToken,
  type TokenFault,
  tradeCode,
  tradeRefresh,
} from "@crm/core/mcp";
import { visitLimit } from "@crm/core/mcp/limits";
import { appOrigin } from "./endpoint";
import type { ResolvedMcpServer } from "./servers";

/** The parts of OAuth that clients call themselves (ADR 0062). None of them reads a cookie. */

const BODY_LIMIT = 16 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

const oauthError = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: NO_STORE });

/** RFC 9728: which server signs people in to a server of ours, and what can be asked for. */
export const protectedResource = (orgSlug: string, server: ResolvedMcpServer) => ({
  resource: `${appOrigin()}${mcpServerPath(orgSlug, server.resource)}`,
  resource_name: server.name,
  authorization_servers: [appOrigin()],
  scopes_supported: server.access.map((kind) => MCP_SCOPES[kind]),
  bearer_methods_supported: ["header"],
});

/** RFC 8414. */
export function authorizationServer() {
  const origin = appOrigin();
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    scopes_supported: Object.values(MCP_SCOPES),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

/** The answer to one request too many; null while there is nothing to wait for. */
function tooMany(wait: number): Response | null {
  if (!wait) return null;
  const response = oauthError(
    "temporarily_unavailable",
    `Too many requests. Try again in ${wait} seconds.`,
    429,
  );
  response.headers.set("Retry-After", String(wait));
  return response;
}

/** RFC 7591. Nothing is stored: the id itself holds what the client said. */
export async function register(request: Request): Promise<Response> {
  const busy = tooMany(visitLimit("register", request.headers));
  if (busy) return busy;
  const body = await readBoundedBody(request, BODY_LIMIT);
  let metadata: unknown = null;
  try {
    metadata = JSON.parse(body ?? "");
  } catch {
    return oauthError("invalid_client_metadata", "Send the client metadata as JSON.");
  }
  const client = registerClient(metadata);
  if (!client)
    return oauthError(
      "invalid_redirect_uri",
      "Name at least one redirect address: https, this computer, or the scheme of an installed application.",
    );
  return Response.json(
    {
      client_id: client.id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // Every client is a public one, whatever it asked for.
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: NO_STORE },
  );
}

async function form(request: Request): Promise<URLSearchParams | null> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!/^application\/x-www-form-urlencoded\b/i.test(type)) return null;
  const body = await readBoundedBody(request, BODY_LIMIT);
  if (body === null) return null;
  const given = new URLSearchParams(body);
  // A parameter that comes twice could be read in one way here and in another one elsewhere.
  return new Set(given.keys()).size === [...given.keys()].length ? given : null;
}

const FAULTS: Record<Exclude<TokenFault["error"], "temporarily_unavailable">, string> = {
  invalid_grant: "The code or refresh token is not valid, or it has ended. Sign in again.",
  invalid_target: "The token belongs to another MCP server.",
};

export async function token(request: Request): Promise<Response> {
  const busy = tooMany(visitLimit("token", request.headers));
  if (busy) return busy;
  const given = await form(request);
  if (!given) return oauthError("invalid_request", "Send each parameter once, as a form.");
  const clientId = given.get("client_id");
  if (!clientId) return oauthError("invalid_request", "The client_id is missing.");
  const common = { clientId, resource: given.get("resource") ?? undefined, origin: appOrigin() };
  let result: IssuedTokens | TokenFault;
  switch (given.get("grant_type")) {
    case "authorization_code": {
      const [code, redirectUri, verifier] = [
        given.get("code"),
        given.get("redirect_uri"),
        given.get("code_verifier"),
      ];
      if (!code || !redirectUri || !verifier)
        return oauthError("invalid_request", "Send code, redirect_uri and code_verifier.");
      result = await tradeCode({ ...common, code, redirectUri, verifier });
      break;
    }
    case "refresh_token": {
      const refresh = given.get("refresh_token");
      if (!refresh) return oauthError("invalid_request", "The refresh_token is missing.");
      result = await tradeRefresh({ ...common, refresh });
      break;
    }
    default:
      return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  if ("wait" in result) return tooMany(result.wait) as Response;
  if ("error" in result) return oauthError(result.error, FAULTS[result.error]);
  return Response.json(
    {
      access_token: result.access,
      token_type: "Bearer",
      expires_in: result.expiresIn,
      refresh_token: result.refresh,
      scope: result.scopes.join(" "),
    },
    { headers: { ...NO_STORE, Pragma: "no-cache" } },
  );
}

/** RFC 7009: the answer is the same whether there was anything to end. */
export async function revoke(request: Request): Promise<Response> {
  const busy = tooMany(visitLimit("token", request.headers));
  if (busy) return busy;
  const given = await form(request);
  const [value, clientId] = [given?.get("token"), given?.get("client_id")];
  if (!value || !clientId) return oauthError("invalid_request", "Send token and client_id.");
  await revokeToken(value, clientId);
  return new Response(null, { status: 200, headers: NO_STORE });
}
