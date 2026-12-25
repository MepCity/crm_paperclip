import { isAppError } from "@crm/core/errors";
import { BUSY_RETRY_SECONDS } from "@crm/core/records/heavy-reads";
import { decodeError, UnexpectedApiError } from "@/lib/api/wire/errors";
import { hasUnsavedWork } from "./unsaved-work-state";

export const CRM_ORG_HEADER = "X-CRM-ORG";
/** The profile refused a request: what the open page shows as allowed is out of date. */
export const PERMISSION_DENIED_EVENT = "crm:permission-denied";

export type ApiFetchOptions = {
  method?: string;
  body?: unknown;
  /** Multipart upload; the browser sets the boundary header. */
  form?: FormData;
  signal?: AbortSignal;
  /** A read that is sent as POST because of its long query. */
  read?: boolean;
  /** A read nobody asked for, such as a poll: it never moves the page to sign-in. */
  background?: boolean;
};

export type ApiFetchFn = (path: string, options?: ApiFetchOptions) => Promise<unknown>;

/**
 * Writes whose body stays under this size are sent with `keepalive`, so a save that is under way
 * when the page is reloaded or closed still reaches the server. Browsers cap the bodies of all
 * pending keepalive requests together at 64 KiB; larger bodies and uploads are sent as before.
 */
export const KEEPALIVE_BODY_LIMIT = 60 * 1024;

/** Body bytes of keepalive requests still pending; a request over the shared cap would fail. */
let pendingKeepaliveBytes = 0;

/** Bytes to reserve for a keepalive write, or `null` when it goes as an ordinary request. */
function keepaliveBytes(method: string, json: string | undefined, form: FormData | undefined) {
  if (form) return null;
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "HEAD") return null;
  const bytes = json === undefined ? 0 : new TextEncoder().encode(json).byteLength;
  return bytes < KEEPALIVE_BODY_LIMIT && pendingKeepaliveBytes + bytes < KEEPALIVE_BODY_LIMIT
    ? bytes
    : null;
}

function redirectToSignIn(): void {
  if (typeof window === "undefined") return;
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
}

/** Same-origin JSON fetch with session cookies and organization header. */
export async function apiFetch(
  orgSlug: string,
  path: string,
  options: ApiFetchOptions = {},
): Promise<unknown> {
  const { method = "GET", body, form, signal } = options;
  const headers = new Headers({ [CRM_ORG_HEADER]: orgSlug });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const json = form || body === undefined ? undefined : JSON.stringify(body);
  const reserved = keepaliveBytes(method, json, form);
  if (reserved !== null) pendingKeepaliveBytes += reserved;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers,
      signal,
      ...(reserved === null ? {} : { keepalive: true }),
      ...(form ? { body: form } : json === undefined ? {} : { body: json }),
    });
  } finally {
    if (reserved !== null) pendingKeepaliveBytes -= reserved;
  }
  if (response.status === 204) return null;
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }
  if (response.ok) {
    if (!text || parsed === undefined) throw decodeError(response.status, null);
    return parsed;
  }
  const error = decodeError(response.status, parsed === undefined ? null : parsed);
  // A read without a session moves to sign-in. A write does not, nor does any read while the page
  // holds what the user typed: the save says the session ended, so they can sign in elsewhere and
  // save again.
  const read = options.read ?? ["GET", "HEAD"].includes(method.toUpperCase());
  if (response.status === 401 && read && !options.background && !hasUnsavedWork())
    redirectToSignIn();
  if (typeof window !== "undefined" && (error as { code?: unknown }).code === "permission_denied")
    window.dispatchEvent(new Event(PERMISSION_DENIED_EVENT));
  throw error;
}

/** What the server had no capacity for, after it let the reader wait: worth one more question. */
const wasBusy = (error: unknown) => isAppError(error) && error.code === "busy";
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (wasBusy(error)) return failureCount < 1;
  if (isAppError(error)) return false;
  if (error instanceof UnexpectedApiError && error.status < 500) return false;
  return failureCount < 3;
}

/** The time a busy server asks for, and a little more, so that not everybody comes back at once. */
export function queryRetryDelay(failureCount: number, error: unknown): number {
  return wasBusy(error)
    ? BUSY_RETRY_SECONDS * 1000 * (1 + Math.random() / 2)
    : Math.min(1000 * 2 ** failureCount, 30_000);
}
