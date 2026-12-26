import { parseEnv, readBoundedBody } from "@crm/core";
import { getAccessSnapshot, throughChannel } from "@crm/core/access";
import { countApiCall } from "@crm/core/api-usage";
import { isAppError } from "@crm/core/errors";
import {
  allowedScopes,
  availableServer,
  type Connection,
  MCP_SCOPES,
  type McpScope,
  type McpServerEntry,
  mcpServerPath,
  notAllowed,
  openConnection,
  serverAudiences,
} from "@crm/core/mcp";
import { callLimit } from "@crm/core/mcp/limits";
import { schemaGate } from "@crm/core/schema-gate";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { UiLanguage } from "@/i18n/resolve-language";
import { errorLanguage } from "@/lib/api/server";
import { maintenanceResponse } from "@/server/maintenance";
import { instructionsOf, toolsOf } from "./servers";
import { answerText, changedText, type McpTool, refusalText, toolContext } from "./tool";
import { toolWords } from "./tool-words";

/** Bytes of one request to a server that only reads. */
export const REQUEST_LIMIT = 256 * 1024;
/** Where records are changed: 100 rows with 10,000 characters each, as much as other addresses take. */
export const CHANGE_LIMIT = 1024 * 1024;
const requestLimit = (server: McpServerEntry) =>
  toolsOf(server.name).some(({ access }) => access === "execute") ? CHANGE_LIMIT : REQUEST_LIMIT;
const NO_STORE = { "Cache-Control": "no-store" };

export const appOrigin = () => new URL(parseEnv(process.env).APP_URL).origin;

/** Where a client learns how to sign in to a server (RFC 9728). */
export const metadataAddress = (orgSlug: string, server: string) =>
  `${appOrigin()}/.well-known/oauth-protected-resource${mcpServerPath(orgSlug, server)}`;

function refuse(status: number, message: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32600, message } },
    { status, headers: { ...NO_STORE, ...headers } },
  );
}

/**
 * What a client asks for when it signs in: all the server can do. The rights of the person and their
 * answer narrow it. One that asked to read alone would never be shown the tools that change something.
 */
const everyScope = ({ access }: McpServerEntry) => access.map((kind) => MCP_SCOPES[kind]).join(" ");

/** The header that sends a client to the sign-in, or to ask for more. */
const challenge = (
  asked: { orgSlug: string; server: McpServerEntry },
  scope: string,
  error?: string,
) =>
  `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${metadataAddress(asked.orgSlug, asked.server.name)}", scope="${scope}"`;

interface Call {
  method?: unknown;
  params?: { name?: unknown; arguments?: unknown };
}

/**
 * One request to a server of an organization. There is no session: size, origin, token, policies,
 * right, access list and scope are checked for each request before anything else happens.
 */
export async function answerMcp(
  request: Request,
  { orgSlug, server: name }: { orgSlug: string; server: string },
): Promise<Response> {
  if ((await schemaGate().state()) !== "ready") return maintenanceResponse(request);
  // A page of another site must not reach a server through somebody's browser.
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== appOrigin()) return refuse(403, "This origin is not allowed.");
  const server = availableServer(name);
  if (!server) return refuse(404, "There is no such MCP server.");
  if (request.method !== "POST") return refuse(405, "Send requests with POST.", { Allow: "POST" });
  const asked = { orgSlug, server };
  const token = /^Bearer +([\w-]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token)
    return refuse(401, "Sign in first.", {
      "WWW-Authenticate": challenge(asked, everyScope(server)),
    });
  const limit = requestLimit(server);
  const body = await readBoundedBody(request, limit);
  if (body === null)
    return refuse(
      413,
      `The request is larger than ${limit / 1024} KB; nothing was done. Send fewer records in one call, or shorter texts.`,
      { Connection: "close" },
    );
  try {
    const connection = await openConnection(request.headers, token, { orgSlug, server: name });
    if (!connection)
      return refuse(401, "The access token is not valid here, or it has ended.", {
        "WWW-Authenticate": challenge(asked, everyScope(server), "invalid_token"),
      });
    const { ctx } = connection;
    const wait = callLimit(ctx);
    if (wait)
      return refuse(429, `Too many calls. Wait ${wait} seconds, then go on more slowly.`, {
        "Retry-After": String(wait),
      });
    const [access, audiences] = await Promise.all([getAccessSnapshot(ctx), serverAudiences(ctx)]);
    const allowed = allowedScopes(access, server, audiences.get(name) ?? null);
    if (!allowed.length) throw notAllowed();
    return await serve(request, body, { asked, connection, allowed });
  } catch (error) {
    const text = refusalText(error);
    if (text === null) console.error("Unexpected MCP error", error);
    return text === null
      ? refuse(500, "Something went wrong.")
      : refuse(isAppError(error) && error.code === "busy" ? 503 : 403, text);
  }
}

async function serve(
  request: Request,
  body: string,
  {
    asked,
    connection,
    allowed,
  }: {
    asked: { orgSlug: string; server: McpServerEntry };
    connection: Connection;
    allowed: readonly McpScope[];
  },
): Promise<Response> {
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "This is not JSON." } },
      { status: 400, headers: NO_STORE },
    );
  }
  // The protocol dropped lists of requests; one of them would hide many calls behind one count.
  if (Array.isArray(parsedBody)) return refuse(400, "Send one request at a time.");
  const { method, params } = (parsedBody ?? {}) as Call;
  // Nothing here ever changes its list of tools, so there is nothing to wait for.
  if (method === "subscriptions/listen") return refuse(404, "Subscriptions are not offered.");
  const tools = toolsOf(asked.server.name);
  const called = method === "tools/call" ? tools.find(({ name }) => name === params?.name) : null;
  if (called && !connection.scopes.includes(MCP_SCOPES[called.access]))
    return refuse(403, "The person did not agree to this when they connected you.", {
      "WWW-Authenticate": challenge(asked, MCP_SCOPES[called.access], "insufficient_scope"),
    });
  const usable = tools.filter(({ access }) => {
    const scope = MCP_SCOPES[access];
    return allowed.includes(scope) && connection.scopes.includes(scope);
  });
  // The library answers these by itself, without the tool.
  if (called && usable.includes(called) && !called.input.safeParse(params?.arguments ?? {}).success)
    countCall(asked, connection, called, false);
  const language = method === "tools/list" ? await errorLanguage(connection.ctx.userId) : "en";
  const handler = createMcpHandler(() => mcpServer(asked, connection, usable, language), {
    maxRequestBodySize: requestLimit(asked.server),
    onerror: (error) => console.warn("MCP request refused:", error.message.slice(0, 200)),
  });
  const response = await handler.fetch(request, { parsedBody });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Calls of tools count among those of the API (ADR 0035), with the module only when it is one. */
function countCall(
  { server, orgSlug }: { orgSlug: string; server: McpServerEntry },
  { ctx, client }: Connection,
  tool: McpTool,
  ok: boolean,
  module?: string,
): void {
  countApiCall(ctx, {
    method: "POST",
    application: { id: `oauth:${client.id}`, name: client.name },
    route: `/mcp/${orgSlug}/${server.name}/${tool.name}`,
    ...(ok && module ? { module } : {}),
    ok,
  });
}

export function mcpServer(
  { server, orgSlug }: { orgSlug: string; server: McpServerEntry },
  connection: Connection,
  tools: readonly McpTool[],
  language: UiLanguage = "en",
): McpServer {
  const { ctx } = connection;
  const mcp = new McpServer(
    { name: server.name, version: "1.0.0", title: `${server.name} (${ctx.orgName})` },
    { instructions: instructionsOf(server.name) },
  );
  for (const tool of tools) {
    const words = toolWords(tool, language);
    mcp.registerTool(
      tool.name,
      {
        ...words,
        inputSchema: tool.input,
        annotations: {
          title: words.title,
          readOnlyHint: tool.access === "read",
          ...(tool.effect
            ? { destructiveHint: tool.effect.destructive, idempotentHint: tool.effect.idempotent }
            : {}),
          openWorldHint: false,
        },
      },
      async (input: Record<string, unknown>) => {
        const module = tool.module?.(input);
        const toText = tool.access === "execute" ? changedText : answerText;
        const count = (ok: boolean) => countCall({ server, orgSlug }, connection, tool, ok, module);
        try {
          // The limits for programs and for somebody else's software hold together (ADR 0042).
          const text = await throughChannel("api", () =>
            throughChannel("external", async () =>
              toText(await tool.run(toolContext(ctx), input), tool.answerLimit),
            ),
          );
          count(true);
          return { content: [{ type: "text" as const, text }] };
        } catch (error) {
          count(false);
          const text = refusalText(error);
          if (text === null) console.error(`Unexpected error of the MCP tool ${tool.name}`, error);
          return {
            isError: true,
            content: [{ type: "text" as const, text: text ?? "Something went wrong." }],
          };
        }
      },
    );
  }
  return mcp;
}
