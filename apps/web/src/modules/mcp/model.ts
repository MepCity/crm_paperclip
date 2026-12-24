import type { AudienceChoices, AudienceSubject } from "@crm/core/audience/model";
import type { McpAccess, McpServerEntry } from "@crm/core/mcp/catalogue";
import type { english } from "@/i18n/catalogs";

/** A server as the page shows it to one person. */
export interface ServerCard extends Pick<McpServerEntry, "name" | "key" | "tags"> {
  /** Null as long as the server has no tools: there is nothing to connect to. */
  url: string | null;
  tools: readonly { name: string; access: McpAccess }[];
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
