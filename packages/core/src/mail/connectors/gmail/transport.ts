export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
  maxResponseBytes?: number;
  /** Transports must honor cancellation; a failed send may already be accepted. */
  signal?: AbortSignal;
}
export interface HttpResponse {
  status: number;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string;
}
/** Injected transport; tests pass a fake, production wires `fetch` outside core. */
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

export const gmailEndpoints = {
  authorization: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
};

type Env = Record<string, string | undefined>;

function testOrigin(env: Env): string | undefined {
  if (env.NODE_ENV === "production" || !env.GMAIL_TEST_ORIGIN) return;
  try {
    const url = new URL(env.GMAIL_TEST_ORIGIN);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1"].includes(url.hostname) &&
      !url.username &&
      !url.password
    )
      return url.origin;
  } catch {
    // A malformed override is ignored.
  }
}

export function gmailEndpoint(endpoint: string, env: Env): string {
  const origin = testOrigin(env);
  if (!origin) return endpoint;
  const url = new URL(endpoint);
  return new URL(url.pathname + url.search, origin).href;
}

const googleHttpOrigins = new Set(
  [gmailEndpoints.token, gmailEndpoints.api].map((url) => new URL(url).origin),
);
const TRANSPORT_FAILURE = "Google mail transport failed.";

export class GmailResponseTooLarge extends Error {
  constructor() {
    super(TRANSPORT_FAILURE);
  }
}

const MAX_RESPONSE_BYTES = 1024 * 1024;

export function createGmailHttpTransport(env: Env, fetcher: typeof fetch = fetch): HttpTransport {
  return async ({ url, signal, maxResponseBytes = MAX_RESPONSE_BYTES, ...request }) => {
    try {
      const target = new URL(url);
      if (!googleHttpOrigins.has(target.origin) || target.username || target.password) {
        throw new Error();
      }
      const timeout = AbortSignal.timeout(30_000);
      const response = await fetcher(gmailEndpoint(url, env), {
        ...request,
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        redirect: "error",
        cache: "no-store",
      });
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxResponseBytes) {
              await reader.cancel();
              throw new GmailResponseTooLarge();
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      }
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.concat(chunks, size).toString("utf8"),
      };
    } catch (error) {
      if (error instanceof GmailResponseTooLarge) throw error;
      throw new Error(TRANSPORT_FAILURE);
    }
  };
}

export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  scopes: string[];
  syncWindowDays: number;
}

/**
 * Env names: GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET,
 * GMAIL_OAUTH_SCOPES (space separated). Values are never committed.
 */
export function readGmailConfig(env: Record<string, string | undefined>): GmailConfig {
  const clientId = env.GMAIL_OAUTH_CLIENT_ID;
  const clientSecret = env.GMAIL_OAUTH_CLIENT_SECRET;
  const scopes = (env.GMAIL_OAUTH_SCOPES?.trim() || `${GMAIL_SEND_SCOPE} ${GMAIL_READ_SCOPE}`)
    .split(/\s+/)
    .filter(Boolean);
  if (!clientId || !clientSecret || scopes.length === 0) {
    throw new Error("Gmail connector is not configured.");
  }
  return { clientId, clientSecret, scopes, syncWindowDays: 30 };
}
