import { AppError, errorText } from "../errors";

/**
 * Reads that look at every record of a module as it is read, each a good part of a second of work
 * for the one thread that also answers everybody else. A few go on at once and give way to other
 * requests; the rest wait, before they start and without a connection. Organizations take turns,
 * so many reads of one do not hold up another; within one the order is that in which they came.
 */
export const HEAVY_READS = 2;
export const HEAVY_READ_WAIT_MS = 15_000;
/** When whoever was turned away should ask again. */
export const BUSY_RETRY_SECONDS = 10;

interface Gate {
  running: number;
  /** By organization; the one that had its turn last comes last. */
  waiting: Map<string, Set<() => void>>;
}
// Registered: the application's bundles hold this module more than once and share one thread.
const GATE = Symbol.for("mepcity.records.heavy-reads");
const shared = globalThis as { [GATE]?: Gate };
shared[GATE] ??= { running: 0, waiting: new Map() };
const gate = shared[GATE];

export const busyError = () =>
  new AppError(
    "busy",
    errorText("busy", "The system is very busy at the moment. Try again in a few seconds."),
  );

/** What the pool says about a connection in use, and about a new one that did not open in time. */
const NO_CONNECTION: readonly string[] = [
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
];
/** Whether a request ended because it got no database connection in time. */
export function waitedForConnection(error: unknown): boolean {
  for (let next = error, depth = 0; next instanceof Error && depth < 8; depth++) {
    if (NO_CONNECTION.includes(next.message)) return true;
    next = next.cause;
  }
  return false;
}

/** Takes one out of the queue of its organization. False when it is not there any more. */
function leave(orgId: string, start: () => void): boolean {
  const own = gate.waiting.get(orgId);
  const left = own?.delete(start) ?? false;
  if (own?.size === 0) gate.waiting.delete(orgId);
  return left;
}
function release(): void {
  // Whoever ends hands its place over, so nobody new comes in between.
  for (const [orgId, own] of gate.waiting)
    for (const next of own) {
      leave(orgId, next);
      if (own.size) {
        gate.waiting.delete(orgId);
        gate.waiting.set(orgId, own);
      }
      next();
      return;
    }
  gate.running--;
}

/** Runs `work` when its turn comes; refuses with `busy` when that takes longer than `waitMs`. */
export async function heavyRead<T>(
  orgId: string,
  work: () => Promise<T>,
  waitMs = HEAVY_READ_WAIT_MS,
): Promise<T> {
  if (gate.running < HEAVY_READS) gate.running++;
  else
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      const own = gate.waiting.get(orgId) ?? new Set();
      gate.waiting.set(orgId, own.add(start));
      if (Number.isFinite(waitMs))
        timer = setTimeout(() => {
          if (leave(orgId, start)) reject(busyError());
        }, waitMs);
    });
  try {
    return await work();
  } finally {
    release();
  }
}
