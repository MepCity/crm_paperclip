import type { OrgContext } from "@crm/core";
import { InMemoryJobQueue } from "@crm/core/jobs";
import { createMailJobCatalog } from "@crm/core/mail/outbox";
import {
  createInMemoryMailRepository,
  type InMemoryMailRepository,
} from "@crm/core/mail/repository";
import { createMailSeed } from "./seed";
import { type MailState, mailStates } from "./state";

export type MemoryMailState = MailState & {
  repository: InMemoryMailRepository;
  queue: InMemoryJobQueue;
};

/** For tests without a database: an example mailbox, and its messages if asked for. */
export async function createMailState(
  ctx: OrgContext,
  options: { includeMessages?: boolean } = {},
): Promise<MemoryMailState> {
  const { repository } = await createMailSeed(ctx, options);
  return { repository, queue: new InMemoryJobQueue(createMailJobCatalog()) };
}

/** From here on this test process keeps mail in memory, one empty state per organization. */
export function keepMailInMemory() {
  const states = new Map<string, MemoryMailState>();
  const open = async ({ orgId }: Pick<OrgContext, "orgId">) => {
    const state = states.get(orgId) ?? {
      repository: createInMemoryMailRepository(),
      queue: new InMemoryJobQueue(createMailJobCatalog()),
    };
    states.set(orgId, state);
    return state;
  };
  mailStates.open = open;
  return open;
}
