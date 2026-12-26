import { createHash, randomBytes } from "node:crypto";
import type { OrgContext } from "@crm/core";
import {
  grantCode,
  type McpScope,
  readMcpResourceSettings,
  registerClient,
  tradeCode,
} from "@crm/core/mcp";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { answerMcp, appOrigin } from "./endpoint";

const REDIRECT = "https://client.example/cb";

/** Connects a client in the name of a person, for tests; answers with its access token. */
export async function connectClient(
  ctx: OrgContext,
  server: string,
  scopes: McpScope[],
): Promise<string> {
  const client = registerClient({ client_name: "Test client", redirect_uris: [REDIRECT] });
  if (!client) throw new Error("not registered");
  const verifier = randomBytes(32).toString("base64url");
  const target = await readMcpResourceSettings(ctx, server);
  if (!target) throw new Error("unknown server");
  const code = await grantCode(ctx, {
    ...{ server: target.id, resource: target.resource, client, scopes, redirectUri: REDIRECT },
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const tokens = await tradeCode({
    ...{ code, verifier, clientId: client.id, redirectUri: REDIRECT, origin: appOrigin() },
  });
  if ("error" in tokens) throw new Error(tokens.error);
  return tokens.access;
}

/** One request to a server as a client sends it, with the status and the message of the answer. */
export async function askServer(
  { orgSlug, server, token }: { orgSlug: string; server: string; token: string },
  method: string,
  params: object = {},
) {
  const response = await answerMcp(
    new Request(`${appOrigin()}/mcp/${orgSlug}/${server}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    { orgSlug, server },
  );
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    // Clients of older versions get the message as the one event of a stream.
    message: JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text),
  };
}

/** The official client of the protocol, connected to a server of this process. */
export async function sdkClient(ctx: OrgContext, server: string, scopes: McpScope[]) {
  const token = await connectClient(ctx, server, scopes);
  const { orgSlug } = ctx;
  const client = new Client({ name: "Test client", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${appOrigin()}/mcp/${orgSlug}/${server}`), {
      fetch: (url, init) => answerMcp(new Request(url, init), { orgSlug, server }),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}
