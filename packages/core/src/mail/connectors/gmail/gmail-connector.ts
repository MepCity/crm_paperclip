import { z } from "zod";
import type { SecretBox } from "../../../secrets/secret-box";
import { type GmailMessage, mapGmailMessage } from "./mapping";
import { revokeGoogleToken } from "./oauth";
import {
  type ChangeSet,
  ConnectorError,
  type ConnectorMailbox,
  GmailDeliveryUnknownError,
  type MailConnector,
  type MappedMessage,
} from "./port";
import { type GmailRead, gmailReceiving } from "./receive";
import {
  type GmailConfig,
  GmailResponseTooLarge,
  gmailEndpoints,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from "./transport";

const { api: API, token: TOKEN_URL } = gmailEndpoints;
const PURPOSE = "mail-refresh-token";
const aad = (m: Pick<ConnectorMailbox, "organizationId">) => ({
  organizationId: m.organizationId,
  purpose: PURPOSE,
});

export async function revokeStoredGmailToken(
  mailbox: Pick<ConnectorMailbox, "organizationId">,
  sealed: string,
  secretBox: SecretBox,
  transport: HttpTransport,
) {
  try {
    await revokeGoogleToken(transport, secretBox.open(sealed, aad(mailbox)));
  } catch {
    // The ciphertext may have been sealed under a key that is no longer available.
  }
}

/** Stores only SecretBox ciphertext, addressed by the mailbox's opaque credentialRef. */
export interface CredentialStore {
  get(credentialRef: string): Promise<string | null>;
  put(credentialRef: string, sealed: string): Promise<void>;
  delete(credentialRef: string): Promise<void>;
}

export function createInMemoryCredentialStore(): CredentialStore {
  const data = new Map<string, string>();
  return {
    get: async (ref) => data.get(ref) ?? null,
    put: async (ref, sealed) => void data.set(ref, sealed),
    delete: async (ref) => void data.delete(ref),
  };
}

export interface GmailConnectorOptions {
  config: GmailConfig;
  transport: HttpTransport;
  secretBox: SecretBox;
  credentials: CredentialStore;
  now?: () => number;
  chargeRead?: (mailbox: ConnectorMailbox, units: number) => Promise<void>;
}

const retryAfter = (res: HttpResponse, nowMs: number): number | null => {
  const raw = res.headers["retry-after"];
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return n >= 0 ? n : null;
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - nowMs) / 1000));
};

const RATE_LIMIT_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

/** Reads only the error reason; the body itself never reaches the error. */
function isRateLimited403(res: HttpResponse): boolean {
  try {
    const parsed = JSON.parse(res.body) as { error?: { errors?: { reason?: unknown }[] } };
    return (parsed.error?.errors ?? []).some(
      (e) => typeof e.reason === "string" && RATE_LIMIT_REASONS.has(e.reason),
    );
  } catch {
    return false;
  }
}

function classify(res: HttpResponse, nowMs: number): ConnectorError | null {
  if (res.status >= 200 && res.status < 300) return null;
  if (res.status === 429 || res.status >= 500 || (res.status === 403 && isRateLimited403(res))) {
    return new ConnectorError("retryable", retryAfter(res, nowMs));
  }
  return new ConnectorError("permanent");
}

const sendAsList = z.object({
  sendAs: z
    .array(
      z.object({
        sendAsEmail: z.string(),
        isPrimary: z.boolean().optional(),
        verificationStatus: z.string().optional(),
      }),
    )
    .default([]),
});

export function createGmailConnector(options: GmailConnectorOptions): MailConnector & {
  /** Seals and stores the refresh token from the OAuth callback. */
  storeRefreshToken(mailbox: ConnectorMailbox, refreshToken: string): Promise<void>;
  /** Gets what `sendRaw` needs from elsewhere, before the message is given to the provider. */
  authorize(mailbox: ConnectorMailbox, signal?: AbortSignal): Promise<void>;
  listSendAs(mailbox: ConnectorMailbox): Promise<z.infer<typeof sendAsList>["sendAs"]>;
} & ReturnType<typeof gmailReceiving> {
  const { config, transport, secretBox, credentials } = options;
  const now = options.now ?? Date.now;
  /** Access tokens live in memory only, keyed by credentialRef. */
  const access = new Map<string, { token: string; expiresAt: number }>();
  const dead = new Set<string>();
  /** Refresh token rejected; no more token requests until it is stored again. */
  const revoked = new Set<string>();

  async function send(req: HttpRequest): Promise<HttpResponse> {
    try {
      return await transport(req);
    } catch (error) {
      // Transport errors may embed request details; surface a safe class only.
      if (req.url === `${API}/messages/send`) throw new GmailDeliveryUnknownError();
      if (req.maxResponseBytes !== undefined && error instanceof GmailResponseTooLarge) {
        throw new ConnectorError("permanent");
      }
      throw new ConnectorError("retryable");
    }
  }

  async function refresh(m: ConnectorMailbox, signal?: AbortSignal): Promise<string> {
    const sealed = await credentials.get(m.credentialRef).catch((error: unknown) => {
      throw new ConnectorError("retryable", null, error);
    });
    if (!sealed) throw new ConnectorError("disconnected");
    let refreshToken: string;
    try {
      refreshToken = secretBox.open(sealed, aad(m));
    } catch {
      throw new ConnectorError("permanent");
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }).toString();
    const res = await send({
      method: "POST",
      url: TOKEN_URL,
      signal,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (res.status === 400 || res.status === 401) {
      revoked.add(m.credentialRef);
      throw new ConnectorError("auth_revoked");
    }
    const err = classify(res, now());
    if (err) throw err;
    let parsed: { access_token?: string; expires_in?: number };
    try {
      parsed = JSON.parse(res.body);
    } catch {
      throw new ConnectorError("permanent");
    }
    if (!parsed.access_token) throw new ConnectorError("permanent");
    access.set(m.credentialRef, {
      token: parsed.access_token,
      expiresAt: now() + Math.max(0, (parsed.expires_in ?? 3600) - 60) * 1000,
    });
    return parsed.access_token;
  }

  async function token(m: ConnectorMailbox, signal?: AbortSignal): Promise<string> {
    if (dead.has(m.credentialRef)) throw new ConnectorError("disconnected");
    if (revoked.has(m.credentialRef)) throw new ConnectorError("auth_revoked");
    const cached = access.get(m.credentialRef);
    if (cached && cached.expiresAt > now()) return cached.token;
    return refresh(m, signal);
  }

  /** One authorised call; a 401 triggers exactly one refresh, then `auth_revoked`. */
  async function call(
    m: ConnectorMailbox,
    method: "GET" | "POST",
    url: string,
    json?: unknown,
    signal?: AbortSignal,
    read?: { units: number; maxResponseBytes?: number },
    permit?: () => Promise<void>,
  ): Promise<unknown> {
    const isDelivery = url === `${API}/messages/send`;
    let bearer = await token(m, signal);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw new ConnectorError("retryable");
      if (read) await options.chargeRead?.(m, read.units);
      await permit?.();
      const res = await send({
        maxResponseBytes: read?.maxResponseBytes,
        ...(signal ? { signal } : {}),
        method,
        url,
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(json === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
      if (res.status === 401) {
        access.delete(m.credentialRef);
        if (attempt === 1) {
          revoked.add(m.credentialRef);
          throw new ConnectorError("auth_revoked");
        }
        bearer = await refresh(m, signal);
        continue;
      }
      const err = classify(res, now());
      if (err) throw Object.assign(err, { httpStatus: res.status });
      try {
        return JSON.parse(res.body);
      } catch {
        if (isDelivery) throw new GmailDeliveryUnknownError();
        throw new ConnectorError("permanent");
      }
    }
    throw new ConnectorError("auth_revoked");
  }

  const listIds = async (m: ConnectorMailbox, url: string, key: string) => {
    const ids: string[] = [];
    let page: string | undefined;
    do {
      const data = (await call(
        m,
        "GET",
        page ? `${url}&pageToken=${encodeURIComponent(page)}` : url,
      )) as {
        nextPageToken?: string;
        [k: string]: unknown;
      };
      ids.push(...extract(data, key));
      page = data.nextPageToken;
    } while (page);
    return ids;
  };

  const read: GmailRead = (m, path, units, signal, maxResponseBytes) =>
    call(m, "GET", `${API}/${path}`, undefined, signal, { units, maxResponseBytes });

  return {
    ...gmailReceiving(read),
    async storeRefreshToken(m, refreshToken) {
      dead.delete(m.credentialRef);
      revoked.delete(m.credentialRef);
      access.delete(m.credentialRef);
      await credentials.put(m.credentialRef, secretBox.seal(refreshToken, aad(m)));
    },

    async listChanges(m, cursor): Promise<ChangeSet> {
      const profile = (await call(m, "GET", `${API}/profile`)) as { historyId?: string };
      const head = String(profile.historyId ?? "");
      if (!head) throw new ConnectorError("permanent");
      const seen = new Set<string>();
      const ordered: string[] = [];
      const add = (ids: string[]) => {
        for (const id of ids)
          if (!seen.has(id)) {
            seen.add(id);
            ordered.push(id);
          }
      };
      const initial = async () => {
        for (const label of m.folder ? [m.folder.toUpperCase()] : ["INBOX", "SENT"]) {
          const q = encodeURIComponent(`newer_than:${config.syncWindowDays}d`);
          add(
            await listIds(m, `${API}/messages?labelIds=${label}&q=${q}&maxResults=100`, "messages"),
          );
        }
        // List order is newest first; process oldest first.
        ordered.reverse();
      };
      if (cursor === null) await initial();
      else {
        try {
          for (const label of m.folder ? [m.folder.toUpperCase()] : ["INBOX", "SENT"]) {
            add(
              await listIds(
                m,
                `${API}/history?startHistoryId=${encodeURIComponent(cursor)}&historyTypes=messageAdded&labelId=${label}&maxResults=100`,
                "history",
              ),
            );
          }
        } catch (e) {
          // Expired history id: fall back to the bounded initial window.
          if ((e as { httpStatus?: number }).httpStatus === 404) {
            seen.clear();
            ordered.length = 0;
            await initial();
          } else throw e;
        }
      }
      return { messageIds: ordered, nextCursor: head };
    },

    async fetchMessage(m, messageId): Promise<MappedMessage | null> {
      try {
        const gm = (await call(
          m,
          "GET",
          `${API}/messages/${encodeURIComponent(messageId)}?format=full`,
        )) as GmailMessage;
        return mapGmailMessage(m.organizationId, m.id, gm);
      } catch (e) {
        if ((e as { httpStatus?: number }).httpStatus === 404) return null;
        throw e;
      }
    },

    async listSendAs(m) {
      const list = sendAsList.safeParse(await call(m, "GET", `${API}/settings/sendAs`));
      if (!list.success) throw new ConnectorError("permanent");
      return list.data.sendAs;
    },

    async authorize(m, signal) {
      await token(m, signal);
    },

    async sendRaw(m, rawMime, signal, threadId, permit) {
      const raw = Buffer.from(rawMime, "utf8").toString("base64url");
      const data = (await call(
        m,
        "POST",
        `${API}/messages/send`,
        { raw, ...(threadId ? { threadId } : {}) },
        signal,
        undefined,
        permit,
      )) as {
        id?: string;
        threadId?: string;
      };
      if (typeof data?.id !== "string" || !data.id) throw new GmailDeliveryUnknownError();
      return {
        providerMessageKey: data.id,
        ...(data.threadId ? { providerThreadKey: data.threadId } : {}),
      };
    },

    async revoke(m) {
      const sealed = await credentials.get(m.credentialRef);
      if (!sealed) return;
      await revokeStoredGmailToken(m, sealed, secretBox, transport);
    },

    async disconnect(m) {
      await credentials.delete(m.credentialRef);
      access.delete(m.credentialRef);
      dead.add(m.credentialRef);
    },
  };
}

function extract(data: Record<string, unknown>, key: string): string[] {
  if (key === "messages") {
    return ((data.messages as { id: string }[] | undefined) ?? []).map((x) => x.id);
  }
  const out: string[] = [];
  for (const h of (data.history as
    | { messagesAdded?: { message: { id: string } }[] }[]
    | undefined) ?? []) {
    for (const a of h.messagesAdded ?? []) out.push(a.message.id);
  }
  return out;
}
