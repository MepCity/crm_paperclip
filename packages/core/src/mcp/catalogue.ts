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
    available: false,
    access: ["read", "execute"],
    tags: ["leadCapture", "dataAnalysis", "recordCreation", "recordUpdate"],
  },
  {
    name: "crm-module-customization",
    key: "customization",
    available: false,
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
    available: false,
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

/** Organization and server of an address of ours, or null for any other address. */
export function readServerAddress(
  address: string,
  origin: string,
): { orgSlug: string; server: McpServerEntry } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  const [, mcp, orgSlug, name, ...rest] = url.pathname.replace(/\/$/, "").split("/");
  const server = availableServer(name ?? "");
  if (url.origin !== origin || url.search || url.username || url.password) return null;
  return mcp === "mcp" && orgSlug && server && !rest.length ? { orgSlug, server } : null;
}
