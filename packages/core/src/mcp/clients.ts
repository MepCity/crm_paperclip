import { z } from "zod";
import { checkAuthThrottle } from "../auth/throttle";
import { outsideRequestSchema } from "../connections/model";
import { type Network, requestOutside } from "../connections/request";
import { sameText, signClient } from "./secrets";

/** An AI client as far as signing in needs to know it. */
export interface McpClient {
  id: string;
  name: string;
  redirectUris: readonly string[];
  /** The host that vouches for the name; null when the client only says so itself. */
  host: string | null;
}

export const CLIENT_LIMITS = {
  redirects: 10,
  redirectLength: 500,
  name: 100,
  /** Of the whole client id, which travels in addresses. */
  id: 3000,
  /** How long a document of a client is used before it is read again. */
  documentMinutes: 10,
} as const;

const REGISTERED = "crmclient";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Schemes a browser handles itself; none of them belongs to an installed application. */
const BROWSER_SCHEMES =
  /^(https?|javascript|data|file|blob|about|vbscript|view-source|filesystem|ftp|wss?|mailto|tel):$/;
/**
 * Schemes that open a part of the operating system or of a browser, share or terminal of another
 * computer. An address of a stranger must not reach them through our page.
 */
const SYSTEM_SCHEMES =
  /^(ms-[a-z0-9.+-]*|microsoft-edge|search|search-ms|shell|res|jar|mk|hcp|intent|android-app|content|chrome[a-z-]*|edge|brave|opera|moz-extension|safari[a-z-]*|resource|x-apple[a-z0-9.+-]*|x-man-page|help|applescript|itms[a-z-]*|apple[a-z-]*|smb|cifs|afp|nfs|dav|davs|webdavs?|ldaps?|ssh|sftp|ftps|telnet|rlogin|rdp|vnc|sms|facetime[a-z-]*|callto|sip|sips):$/;

export const isLoopback = (url: URL) => url.protocol === "http:" && LOOPBACK.has(url.hostname);

/** Whether an answer goes to an address of the net, or stays on the computer of the person. */
export function redirectTarget(uri: string): { host: string; local: boolean } {
  const url = new URL(uri);
  if (url.protocol === "https:") return { host: url.host, local: LOOPBACK.has(url.hostname) };
  return { host: isLoopback(url) ? url.host : url.protocol.slice(0, -1), local: true };
}

/** https, this computer, or an application installed on it (RFC 8252). */
export function isRedirectUri(value: string): boolean {
  if (value.length > CLIENT_LIMITS.redirectLength || /[\s\\<>"]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password || value.includes("#")) return false;
  if (url.protocol === "https:") return url.hostname !== "";
  if (BROWSER_SCHEMES.test(url.protocol) || SYSTEM_SCHEMES.test(url.protocol))
    return isLoopback(url);
  return value.includes("://");
}

/** The exact address. On this computer the port may differ: a client takes the one that is free. */
export function allowsRedirect(client: McpClient, uri: string): boolean {
  if (!isRedirectUri(uri)) return false;
  if (client.redirectUris.includes(uri)) return true;
  const asked = new URL(uri);
  if (!isLoopback(asked)) return false;
  asked.port = "";
  return client.redirectUris.some((known) => {
    const url = new URL(known);
    if (!isLoopback(url)) return false;
    url.port = "";
    return url.href === asked.href;
  });
}

/** Text of a stranger that is shown to a person: one line, without characters that hide or turn. */
const cleanName = (value: string) =>
  value
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim()
    .slice(0, CLIENT_LIMITS.name);

const metadataSchema = z.object({
  client_name: z.string().max(1000).optional(),
  redirect_uris: z.array(z.string()).min(1).max(50),
});

function readMetadata(value: unknown): { name: string; redirectUris: string[] } | null {
  const parsed = metadataSchema.safeParse(value);
  if (!parsed.success) return null;
  const redirectUris = [...new Set(parsed.data.redirect_uris)]
    .filter(isRedirectUri)
    .slice(0, CLIENT_LIMITS.redirects);
  const [first] = redirectUris;
  if (!first) return null;
  return {
    name: cleanName(parsed.data.client_name ?? "") || redirectTarget(first).host,
    redirectUris,
  };
}

/**
 * Dynamic registration that stores nothing: the id holds what the client said about itself, under
 * a keyed hash. Null when the client names no address that an answer may go to.
 */
export function registerClient(metadata: unknown): McpClient | null {
  const read = readMetadata(metadata);
  if (!read) return null;
  const payload = Buffer.from(JSON.stringify([read.name, read.redirectUris])).toString("base64url");
  const id = `${REGISTERED}.${payload}.${signClient(payload)}`;
  return id.length > CLIENT_LIMITS.id ? null : { id, ...read, host: null };
}

function registeredClient(id: string): McpClient | null {
  const [kind, payload, signature, ...rest] = id.split(".");
  if (kind !== REGISTERED || !payload || !signature || rest.length) return null;
  if (!sameText(signature, signClient(payload))) return null;
  const [name, redirectUris] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return { id, name, redirectUris, host: null };
}

/** The address of a client metadata document, or null when the id is none. */
function documentAddress(id: string): URL | null {
  let url: URL;
  try {
    url = new URL(id);
  } catch {
    return null;
  }
  const plain = url.protocol === "https:" && !url.port && !url.username && !url.password;
  return plain && !url.hash && url.pathname !== "/" && url.href === id ? url : null;
}

const documents = new Map<string, { until: number; client: McpClient | null }>();
const MAX_DOCUMENTS = 200;

async function readDocument(url: URL, network?: Network): Promise<McpClient | null> {
  try {
    const { status, body } = await requestOutside(
      {
        kind: "none",
        hosts: [url.hostname],
        placement: "header",
        keyName: "",
        userName: "",
        secret: "",
      },
      outsideRequestSchema.parse({
        connection: "mcp",
        url: url.href,
        headers: { accept: "application/json" },
      }),
      { milliseconds: 5_000, redirects: 0, ...(network ? { network } : {}) },
    );
    // Only a document that names its own address speaks for it.
    if (status !== 200 || (body as { client_id?: unknown } | null)?.client_id !== url.href)
      return null;
    const read = readMetadata(body);
    return read && { id: url.href, ...read, host: url.hostname };
  } catch {
    return null;
  }
}

/**
 * The client behind an id, or null. A document is read from the net, so this is asked only for a
 * person who is signed in, and not without end for one.
 */
export async function findClient(
  id: string,
  userId: string,
  { network, now = Date.now() }: { network?: Network; now?: number } = {},
): Promise<McpClient | null> {
  if (id.length > CLIENT_LIMITS.id) return null;
  const registered = registeredClient(id);
  if (registered) return registered;
  const url = documentAddress(id);
  if (!url) return null;
  const known = documents.get(id);
  if (known && known.until > now) return known.client;
  if (!checkAuthThrottle("client-metadata", null, userId, now)) return null;
  const client = await readDocument(url, network);
  documents.set(id, {
    client,
    until: now + (client ? CLIENT_LIMITS.documentMinutes : 1) * 60_000,
  });
  if (documents.size > MAX_DOCUMENTS) documents.delete(documents.keys().next().value as string);
  return client;
}
