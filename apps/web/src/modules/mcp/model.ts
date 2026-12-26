import type { AudienceChoices, AudienceSubject } from "@crm/core/audience/model";
import type { McpAccess, McpServerEntry } from "@crm/core/mcp/catalogue";
import { english, type MessageKey } from "@/i18n/catalogs";

/** A server as the page shows it to one person. */
export interface ServerCard extends Pick<McpServerEntry, "name" | "tags"> {
  id: string;
  key: McpServerEntry["key"] | "own" | "global";
  description?: string | null;
  enabled?: boolean;
  restricted?: boolean;
  createdAt?: string | null;
  createdBy?: string | undefined;
  updatedAt?: string | null;
  updatedBy?: string | undefined;
  /** Null when the tab does not offer a connection to this server. */
  url: string | null;
  tools: readonly { name: string; access: McpAccess; title?: string }[];
  /** Whether the person has the right and is on the access list. */
  allowed: boolean;
  /** Null for everybody. Read only for those who may change it. */
  audience: readonly AudienceSubject[] | null;
}

export interface McpPageData {
  orgSlug: string;
  servers: readonly ServerCard[];
  /** Given to those who decide who may use a server. */
  choices: AudienceChoices | null;
  manager?: boolean;
  admin?: boolean;
}

type Clients = typeof english.mcp.clients;
/** The clients with a tab of their own; names, steps and links are texts (`mcp.clients`). */
export type McpClientId = keyof Clients;
export const CLIENTS: readonly McpClientId[] = ["desktop", "editor", "workbench"];
/** Those that open by a link which already holds the server. */
export const LINKED_CLIENTS = ["workbench", "editor"] as const;
export const STEPS = ["one", "two", "three", "four"] as const;

const base64 = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/=+$/, "");

/** What the install links of the clients are filled with. */
export function linkParts({ name, url }: { name: string; url: string }) {
  return {
    name: encodeURIComponent(name),
    config: encodeURIComponent(JSON.stringify({ name, type: "http", url })),
    encoded: encodeURIComponent(base64(JSON.stringify({ url }))),
  };
}

/** The entry of a client's configuration file. */
export const configurationFile = ({ name, url }: { name: string; url: string }) =>
  JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2);

export type ToolGroupKey = keyof typeof english.mcp.groups;
export interface ToolChoice {
  name: string;
  title: string;
}
export interface ToolGroup {
  key: ToolGroupKey;
  tools: readonly ToolChoice[];
}

export function matchesTool(name: string, title: string, query: string) {
  const search = query.trim().toLowerCase();
  return name.toLowerCase().includes(search) || title.toLowerCase().includes(search);
}

export function toolDescription(name: string, t: (key: MessageKey) => string) {
  return Object.hasOwn(english.mcp.tools, name)
    ? t(`mcp.tools.${name as keyof typeof english.mcp.tools}`)
    : Object.hasOwn(english.mcp.builder, name)
      ? t(`mcp.builder.${name as keyof typeof english.mcp.builder}.title`)
      : "";
}
