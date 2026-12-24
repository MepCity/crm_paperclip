/**
 * Process-local throttle for credential posts: one bucket per client IP (only when a trusted
 * proxy supplies it) and one per target account. The per-account bucket is deliberately
 * generous so a stranger cannot lock a real user out for long. Counters live in memory, like
 * the library's own limiter; a shared store is architecture work tracked separately.
 */
const WINDOW_MS = 15 * 60_000;
const LIMITS = { ip: 30, account: 12 } as const;

// The application's bundles hold this module more than once; what they count is one.
const HITS = Symbol.for("crm.throttle");
const shared = globalThis as typeof globalThis & {
  [HITS]?: Map<string, { count: number; resetAt: number }>;
};
shared[HITS] ??= new Map();
const hits = shared[HITS];

/** Counts one attempt; the seconds to wait when it is one too many in its window, else 0. */
export function hitWithin(
  key: string,
  limit: number,
  windowMs = WINDOW_MS,
  now = Date.now(),
): number {
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    if (!entry) sweep(now);
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return 0;
  }
  entry.count += 1;
  return entry.count <= limit ? 0 : Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
}
const hit = (key: string, limit: number, now: number): boolean =>
  hitWithin(key, limit, WINDOW_MS, now) === 0;

/** The most counters kept; so many that nobody pushes out the counter of an account cheaply. */
const MOST = 100_000;
const FEW = 5_000;
let sweepAt = FEW;

/** Makes room for a new counter: addresses and accounts are free to invent, memory is not. */
function sweep(now: number): void {
  if (hits.size < sweepAt) return;
  for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  if (hits.size >= MOST) for (const key of [...hits.keys()].slice(0, MOST / 4)) hits.delete(key); // the oldest
  // Not at every new counter while a flood lasts.
  sweepAt = Math.min(MOST, Math.max(FEW, hits.size * 2));
}

export type AuthThrottleKind =
  | "sign-in"
  | "sign-up"
  | "reset-request"
  | "reset"
  | "second-factor"
  | "password"
  | "client-metadata";

/** Returns false when this attempt exceeds a bucket. */
export function checkAuthThrottle(
  kind: AuthThrottleKind,
  ip: string | null,
  email: string,
  now = Date.now(),
): boolean {
  const ipOk = ip ? hit(`${kind}:ip:${ip}`, LIMITS.ip, now) : true;
  const accountOk = email ? hit(`${kind}:account:${email}`, LIMITS.account, now) : true;
  return ipOk && accountOk;
}

export function resetAuthThrottleForTests(): void {
  hits.clear();
  sweepAt = FEW;
}
