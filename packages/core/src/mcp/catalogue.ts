/** The MCP servers of the application (ADR 0062). Shared with the browser. */

export const MCP_SCOPES = { read: "mcp:read", execute: "mcp:execute" } as const;
export type McpAccess = keyof typeof MCP_SCOPES;
export type McpScope = (typeof MCP_SCOPES)[McpAccess];

export interface McpServerEntry {
  /** Part of its address and what clients show; never changes once people connected to it. */
  name: string;
  /** Key of its texts in the messages `mcp.servers`. */
  key: "insights" | "operations" | "customization" | "automation";
  /** False until it has tools: the page shows what it will be and offers no way to connect. */
  available: boolean;
  /** What its tools do; `execute` as soon as one of them changes something. */
  access: readonly McpAccess[];
  /** Keys of its tags in the messages `mcp.tags`, in the order of the reference. */
  tags: readonly string[];
}

export const MCP_SERVERS = [
  {
    name: "crm-data-insights",
    key: "insights",
    available: true,
    access: ["read"],
    tags: ["metrics", "forecasting", "processAnalysis", "operationalReviews", "churnAnalysis"],
  },
  {
    name: "crm-data-operations",
    key: "operations",
    available: true,
    access: ["read", "execute"],
    tags: ["leadCapture", "dataAnalysis", "recordCreation", "recordUpdate"],
  },
  {
    name: "crm-module-customization",
    key: "customization",
    available: true,
    access: ["read", "execute"],
    tags: [
      "moduleConfiguration",
      "fieldManagement",
      "layoutCustomization",
      "moduleDiscovery",
      "dataModeling",
    ],
  },
  {
    name: "crm-automation",
    key: "automation",
    available: true,
    access: ["read", "execute"],
    tags: ["workflowManagement", "processAutomation", "emailNotification", "webhooks"],
  },
] as const satisfies readonly McpServerEntry[];
export type McpServerName = (typeof MCP_SERVERS)[number]["name"];

const servers: readonly McpServerEntry[] = MCP_SERVERS;

/** A server that can be connected to, or undefined. */
export const availableServer = (name: string): McpServerEntry | undefined =>
  servers.find((server) => server.available && server.name === name);

/** Whether any tool changes something yet; without one the right to it would control nothing. */
export const hasExecuteTools = (): boolean =>
  servers.some(({ available, access }) => available && access.includes("execute"));

export const mcpServerPath = (orgSlug: string, server: string) => `/mcp/${orgSlug}/${server}`;

export const GLOBAL_MCP_SERVER = "global";

export const MAX_MCP_SERVERS = 200;
export const MAX_MCP_TOOLS = 300;
export const isOwnMcpServer = (id: string) => id.startsWith("own_");
export const isOwnMcpResource = (value: string) => /^custom_[A-Za-z0-9_-]{43}$/.test(value);

export function isMcpResource(value: string): boolean {
  return Boolean(availableServer(value)) || value === GLOBAL_MCP_SERVER || isOwnMcpResource(value);
}

/** Organization and resource of an address of ours, or null for any other address. */
export function readMcpResource(
  address: string,
  origin: string,
): { orgSlug: string; resource: string } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const [, mcp, orgSlug, resource, ...rest] = url.pathname.replace(/\/$/, "").split("/");
  if (url.origin !== origin || url.search || url.hash || url.username || url.password) return null;
  return mcp === "mcp" && orgSlug && resource && isMcpResource(resource) && !rest.length
    ? { orgSlug, resource }
    : null;
}

/** Organization and built-in server of an address of ours. */
export function readServerAddress(address: string, origin: string) {
  const target = readMcpResource(address, origin);
  const server = target && availableServer(target.resource);
  return target && server ? { orgSlug: target.orgSlug, server } : null;
}
