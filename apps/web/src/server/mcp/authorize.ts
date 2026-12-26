import type { SessionUser } from "@crm/core";
import { type OrgContext, requireOrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { isAppError } from "@crm/core/errors";
import {
  allowedScopes,
  allowsRedirect,
  findClient,
  grantCode,
  MCP_SCOPES,
  type McpClient,
  type McpScope,
  readMcpResource,
  readMcpResourceSettings,
  redirectTarget,
} from "@crm/core/mcp";
import { consentLimit } from "@crm/core/mcp/limits";
import { appOrigin } from "./endpoint";
import { type ResolvedMcpServer, resolveMcpServer } from "./servers";

/** What the consent page asks a person, once everything a client sent has been checked. */
export interface Authorization {
  client: McpClient;
  ctx: OrgContext;
  server: ResolvedMcpServer;
  /** What the person can hand on: asked for by the client and allowed to them. */
  scopes: readonly McpScope[];
  redirectUri: string;
  challenge: string;
  state: string | null;
}
/** Nothing is sent to an address before a person chose to: anybody can register a client. */
export type AuthorizationProblem = {
  problem: "client" | "redirect" | "request" | "server" | "organization" | "notAllowed";
  /** Where the client waits for an answer, once that address was checked. */
  back?: { url: string; host: string };
};

type Query = Record<string, string | string[] | undefined>;

/** The address of the client with an answer in it, always with the name of this server (RFC 9207). */
export function answerAddress(
  redirectUri: string,
  state: string | null,
  answer: Record<string, string>,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", appOrigin());
  return url.href;
}

/**
 * Reads the request of a client for the person who is signed in. An `EntryRefusedError` of the
 * organization's policies goes through to the caller.
 */
export async function readAuthorization(
  query: Query,
  user: SessionUser,
  headers: Headers,
): Promise<Authorization | AuthorizationProblem> {
  const one = (name: string) => {
    const value = query[name];
    return typeof value === "string" ? value : null;
  };
  const client = await findClient(one("client_id") ?? "", user.id);
  if (!client) return { problem: "client" };
  const redirectUri = one("redirect_uri") ?? "";
  if (!allowsRedirect(client, redirectUri)) return { problem: "redirect" };
  const state = one("state");
  const refused = (
    problem: AuthorizationProblem["problem"],
    error: string,
  ): AuthorizationProblem => ({
    problem,
    back: {
      url: answerAddress(redirectUri, state, { error }),
      host: redirectTarget(redirectUri).host,
    },
  });
  const challenge = one("code_challenge") ?? "";
  if (
    one("response_type") !== "code" ||
    one("code_challenge_method") !== "S256" ||
    !/^[\w-]{43}$/.test(challenge) ||
    (state?.length ?? 0) > 2000
  )
    return refused("request", "invalid_request");
  const address = readMcpResource(one("resource") ?? "", appOrigin());
  if (!address) return refused("server", "invalid_target");
  const { orgSlug, resource } = address;
  let ctx: OrgContext;
  try {
    ctx = await requireOrgContext(headers, orgSlug);
  } catch (error) {
    if (isAppError(error) && error.code === "not_found")
      return refused("organization", "access_denied");
    throw error;
  }
  const [access, settings] = await Promise.all([
    getAccessSnapshot(ctx),
    readMcpResourceSettings(ctx, resource),
  ]);
  if (!settings?.enabled) return refused("server", "invalid_target");
  const server = resolveMcpServer(settings);
  const known: readonly string[] = Object.values(MCP_SCOPES);
  // Scopes of others, such as one for refresh tokens, are left out as the protocol asks.
  const asked = (one("scope") ?? "").split(" ").filter((scope) => known.includes(scope));
  const scopes = allowedScopes(access, server, server.audience).filter(
    (scope) => !asked.length || asked.includes(scope),
  );
  if (!scopes.length) return refused("notAllowed", "access_denied");
  return { client, ctx, server, scopes, redirectUri, challenge, state };
}

/** The answer of the person, as the address their browser goes to next. */
export async function answerAuthorization(
  { client, ctx, server, scopes, redirectUri, challenge, state }: Authorization,
  agreed: boolean,
): Promise<string> {
  if (!agreed) return answerAddress(redirectUri, state, { error: "access_denied" });
  if (consentLimit(ctx))
    return answerAddress(redirectUri, state, { error: "temporarily_unavailable" });
  const code = await grantCode(ctx, {
    server: server.id,
    resource: server.resource,
    client,
    scopes,
    redirectUri,
    challenge,
  });
  return answerAddress(redirectUri, state, { code });
}
