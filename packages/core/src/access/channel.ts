import { AsyncLocalStorage } from "node:async_hooks";
import type { Channel } from "../compliance/model";

/**
 * A way out of the application. `external` is everything that hands values to somebody else's
 * program: webhooks, connections, queries, widgets, scripts in the browser and custom addresses.
 */
export type WayOut = Channel | "external";

const key = Symbol.for("mepcity.access.channel");
const shared = globalThis as { [key]?: AsyncLocalStorage<ReadonlySet<WayOut>> };
/** Route handlers, server actions and jobs load separate copies of this module; they share it. */
shared[key] ??= new AsyncLocalStorage<ReadonlySet<WayOut>>();
const current = shared[key];

/**
 * Runs `work` with every access snapshot limited to what may leave this way (ADR 0042). A way
 * inside another keeps to the limits of both: a query of a function that the API started.
 */
export const throughChannel = <T>(channel: WayOut, work: () => Promise<T>): Promise<T> =>
  current.run(new Set([...currentChannels(), channel]), work);

export const currentChannels = (): ReadonlySet<WayOut> => current.getStore() ?? new Set();
