import type { OrgContext } from "@crm/core";
import { InMemoryJobQueue } from "@crm/core/jobs";
import { createMailJobCatalog } from "@crm/core/mail/outbox";
import { createInMemoryMailRepository } from "@crm/core/mail/repository";
import { createMailSeed } from "./seed";

/** Ephemeral staging state only. No worker consumes this queue and no provider is connected. */
export async function createMailState(
  ctx: OrgContext,
  options: { includeMessages?: boolean; demoMailbox?: boolean } = {},
) {
  const seed =
    options.demoMailbox === false
      ? {
          repository: createInMemoryMailRepository(),
          content: new Map<string, { body: string; bodyHtml?: string; unread: boolean }>(),
        }
      : await createMailSeed(ctx, { includeMessages: options.includeMessages ?? false });
  let tail = Promise.resolve();
  return {
    ...seed,
    bodies: new Map<string, string>(),
    queue: new InMemoryJobQueue(createMailJobCatalog()),
    // Serialize compose's multi-step repository writes, including concurrent key replays.
    async exclusive<T>(work: () => Promise<T>): Promise<T> {
      const previous = tail;
      let release = () => {};
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await work();
      } finally {
        release();
      }
    },
  };
}

// On globalThis: the background worker and the routes are separate bundles of one process.
const statesKey = Symbol.for("crm.mail.states");
const shared = globalThis as typeof globalThis & {
  [statesKey]?: Map<string, ReturnType<typeof createMailState>>;
};
shared[statesKey] ??= new Map();
const states = shared[statesKey];
/** The organization's mail state if a user has opened it; background work never creates one. */
export function openedMailState(orgId: string) {
  return states.get(orgId);
}
export function getMailState(ctx: OrgContext) {
  let state = states.get(ctx.orgId);
  if (!state) {
    // Nobody has connected an account, so none is shown; the seed is for tests.
    state = createMailState(ctx, { demoMailbox: false });
    states.set(ctx.orgId, state);
    void state.catch(() => states.delete(ctx.orgId));
  }
  return state;
}
