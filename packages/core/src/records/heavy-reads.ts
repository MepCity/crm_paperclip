import { AppError, errorText } from "../errors";

/**
 * Reads that look at every record of a module as it is read, each a good part of a second of work
 * for the one thread that also answers everybody else. A few go on at once and give way to other
 * requests; the rest wait in the order they came, before they start and without a connection.
 */
export const HEAVY_READS = 2;
export const HEAVY_READ_WAIT_MS = 15_000;
/** When whoever was turned away should ask again. */
export const BUSY_RETRY_SECONDS = 10;

interface Gate {
  running: number;
  waiting: Set<() => void>;
}
// Registered: the application's bundles hold this module more than once and share one thread.
const GATE = Symbol.for("mepcity.records.heavy-reads");
const shared = globalThis as { [GATE]?: Gate };
shared[GATE] ??= { running: 0, waiting: new Set() };
const gate = shared[GATE];

export const busyError = () =>
  new AppError(
    "busy",
    errorText("busy", "The system is very busy at the moment. Try again in a few seconds."),
  );

/** Whether a request ended because all database connections stayed in use for too long. */
export function waitedForConnection(error: unknown): boolean {
  for (let next = error, depth = 0; next instanceof Error && depth < 8; depth++) {
    if (next.message === "timeout exceeded when trying to connect") return true;
    next = next.cause;
  }
  return false;
}

/** Runs `work` when its turn comes; refuses with `busy` when that takes longer than `waitMs`. */
export async function heavyRead<T>(work: () => Promise<T>, waitMs = HEAVY_READ_WAIT_MS) {
  if (gate.running < HEAVY_READS) gate.running++;
  // Whoever ends hands its place over, so nobody new comes in between.
  else
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      gate.waiting.add(start);
      if (Number.isFinite(waitMs))
        timer = setTimeout(() => {
          if (gate.waiting.delete(start)) reject(busyError());
        }, waitMs);
    });
  try {
    return await work();
  } finally {
    const [next] = gate.waiting;
    if (next) {
      gate.waiting.delete(next);
      next();
    } else gate.running--;
  }
}
