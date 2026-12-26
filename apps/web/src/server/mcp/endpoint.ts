import { parseEnv, readBoundedBody } from "@crm/core";
import { getAccessSnapshot, throughChannel } from "@crm/core/access";
import { countApiCall } from "@crm/core/api-usage";
import { isAppError } from "@crm/core/errors";
import {
  allowedScopes,
  type Connection,
  findMcpResource,
  MCP_SCOPES,
  type McpScope,
  mcpServerPath,
  notAllowed,
  openConnection,
  readMcpSettings,
  recordMcpCall,
} from "@crm/core/mcp";
import { callLimit } from "@crm/core/mcp/limits";
import { schemaGate } from "@crm/core/schema-gate";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { UiLanguage } from "@/i18n/resolve-language";
import { errorLanguage } from "@/lib/api/server";
import { encodeError } from "@/lib/api/wire/errors";
import { maintenanceResponse } from "@/server/maintenance";
import { executeToolInput, progressiveTools } from "./progressive";
import { instructionsOf, type ResolvedMcpServer, resolveMcpServer, toolRegistry } from "./servers";
import { answerText, changedText, type McpTool, refusalText, toolContext } from "./tool";
import { toolWords } from "./tool-words";

/** Bytes of one request to a server that only reads. */
export const REQUEST_LIMIT = 256 * 1024;
/** Where records are changed: 100 rows with 10,000 characters each, as much as other addresses take. */
export const CHANGE_LIMIT = 1024 * 1024;
const requestLimit = (server: ResolvedMcpServer) =>
  server.access.includes("execute") ? CHANGE_LIMIT : REQUEST_LIMIT;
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
const everyScope = ({ access }: ResolvedMcpServer) =>
  access.map((kind) => MCP_SCOPES[kind]).join(" ");

/** The header that sends a client to the sign-in, or to ask for more. */
const challenge = (
  asked: { orgSlug: string; server: ResolvedMcpServer },
  scope: string,
  error?: string,
) =>
  `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${metadataAddress(asked.orgSlug, asked.server.resource)}", scope="${scope}"`;

const rateLimited = (wait: number) =>
  refuse(429, `Too many calls. Wait ${wait} seconds, then go on more slowly.`, {
    "Retry-After": String(wait),
  });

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
  try {
    const found = await findMcpResource(orgSlug, name);
    if (!found?.enabled) return refuse(404, "There is no such MCP server.");
    const server = resolveMcpServer(found);
    if (request.method !== "POST")
      return refuse(405, "Send requests with POST.", { Allow: "POST" });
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
    const connection = await openConnection(request.headers, token, { orgSlug, server: server.id });
    if (!connection)
      return refuse(401, "The access token is not valid here, or it has ended.", {
        "WWW-Authenticate": challenge(asked, everyScope(server), "invalid_token"),
      });
    const { ctx } = connection;
    const wait = callLimit(ctx);
    if (wait) return await serve(request, body, { asked, connection, allowed: [], wait });
    const [access, current] = await Promise.all([
      getAccessSnapshot(ctx),
      readMcpSettings(ctx, server.id),
    ]);
    if (!current?.enabled || current.resource !== name)
      return refuse(404, "There is no such MCP server.");
    const resolved = resolveMcpServer(current);
    const allowed = allowedScopes(access, resolved, current.audience);
    return await serve(request, body, {
      asked: { orgSlug, server: resolved },
      connection,
      allowed,
    });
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
    wait = 0,
  }: {
    asked: { orgSlug: string; server: ResolvedMcpServer };
    connection: Connection;
    allowed: readonly McpScope[];
    wait?: number;
  },
): Promise<Response> {
  const started = performance.now();
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    if (wait) return rateLimited(wait);
    if (!allowed.length) throw notAllowed();
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "This is not JSON." } },
      { status: 400, headers: NO_STORE },
    );
  }
  const { server } = asked;
  const granted = (tool: McpTool) => connection.scopes.includes(MCP_SCOPES[tool.access]);
  const usable = server.tools.filter(
    (tool) => allowed.includes(MCP_SCOPES[tool.access]) && granted(tool),
  );
  const wrappers = server.global ? progressiveTools(usable) : [];
  const call = (parsedBody ?? {}) as Call;
  const args = call.params?.arguments === undefined ? {} : call.params.arguments;
  const routed =
    server.global && call.method === "tools/call" && call.params?.name === "executeTool"
      ? executeToolInput.safeParse(args).data
      : undefined;
  const requestedName = routed?.name ?? call.params?.name;
  const tools = server.global
    ? routed
      ? usable.filter(({ name }) => name === routed.name)
      : wrappers
    : usable;
  const direct = !server.global || routed !== undefined;
  const called =
    call.method === "tools/call" && typeof requestedName === "string"
      ? (direct ? server.tools : wrappers).find(({ name }) => name === requestedName)
      : undefined;
  const logName =
    called?.name ??
    (call.method === "tools/call" && typeof requestedName === "string"
      ? (toolRegistry.get(requestedName)?.name ?? (routed ? "executeTool" : undefined))
      : undefined);
  const log = async (code: number) => {
    if (!logName) return;
    try {
      await recordMcpCall(connection.ctx, {
        server: server.id,
        tool: logName,
        code,
        duration: Math.round(performance.now() - started),
        client: connection.client.name,
      });
    } catch (error) {
      console.error("Could not store MCP call metadata", error);
    }
  };

  if (wait) {
    await log(429);
    return rateLimited(wait);
  }
  if (!allowed.length) {
    await log(403);
    throw notAllowed();
  }
  // A list would hide many requests behind one rate-limit count.
  if (Array.isArray(parsedBody)) return refuse(400, "Send one request at a time.");
  if (call.method === "subscriptions/listen") return refuse(404, "Subscriptions are not offered.");
  if (direct && called && !granted(called)) {
    await log(403);
    return refuse(403, "The person did not agree to this when they connected you.", {
      "WWW-Authenticate": challenge(asked, MCP_SCOPES[called.access], "insufficient_scope"),
    });
  }

  let rejectedCode: number | undefined;
  if (call.method === "tools/call") {
    if (!called || !tools.includes(called)) {
      rejectedCode = called ? 403 : 404;
    } else if (!called.input.safeParse(routed?.arguments ?? args).success) {
      rejectedCode = 400;
      countCall(asked, connection, called, false);
    }
  }
  // Dispatch a progressive execution through the same SDK schema and callback as a direct call.
  if (routed) parsedBody = { ...call, params: { name: routed.name, arguments: routed.arguments } };
  const language = call.method === "tools/list" ? await errorLanguage(connection.ctx.userId) : "en";
  const handler = createMcpHandler(() => mcpServer(asked, connection, tools, log, language), {
    maxRequestBodySize: requestLimit(server),
    onerror: (error) => console.warn("MCP request refused:", error.message.slice(0, 200)),
  });
  const response = await handler.fetch(request, { parsedBody });
  // Rejected requests never enter the tool callback. In a stream, executed tools can finish after
  // the response headers go out, so the callback itself records their final status and duration.
  if (rejectedCode !== undefined || response.status >= 400) {
    await log(rejectedCode ?? response.status);
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Calls of tools count among those of the API (ADR 0035), with the module only when it is one. */
function countCall(
  { server, orgSlug }: { orgSlug: string; server: ResolvedMcpServer },
  { ctx, client }: Connection,
  tool: McpTool,
  ok: boolean,
  module?: string,
): void {
  countApiCall(ctx, {
    method: "POST",
    application: { id: `oauth:${client.id}`, name: client.name },
    route: `/mcp/${orgSlug}/${server.id}/${tool.name}`,
    ...(ok && module ? { module } : {}),
    ok,
  });
}

export function mcpServer(
  { server, orgSlug }: { orgSlug: string; server: ResolvedMcpServer },
  connection: Connection,
  tools: readonly McpTool[],
  log: (code: number) => Promise<void> = async () => {},
  language: UiLanguage = "en",
): McpServer {
  const { ctx } = connection;
  const about = instructionsOf(server.id, server.tools, server.customized);
  const instructions = server.global
    ? `Find tools with searchTools, read their schemas with getToolDetails, then call executeTool. ${about}`
    : about;
  const mcp = new McpServer(
    { name: server.name, version: "1.0.0", title: `${server.name} (${ctx.orgName})` },
    { instructions },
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
          await log(200);
          return { content: [{ type: "text" as const, text }] };
        } catch (error) {
          count(false);
          await log(encodeError(error).status);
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
