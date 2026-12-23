import type { OrgContext } from "@crm/core";
import type { JobQueue } from "@crm/core/jobs";
import { createPostgresMailRepository } from "@crm/core/mail/storage";
import type { MailRepository } from "@crm/core/mail/types";
import { jobQueue } from "@/server/automation/queue";

export interface MailState {
  repository: MailRepository;
  queue: JobQueue;
}

/** Mailboxes and what waits to be sent, in PostgreSQL; the process keeps nothing of them. */
export const mailState: MailState = {
  repository: createPostgresMailRepository(),
  queue: jobQueue,
};

/** Replaced by tests that run without a database (`memory-state.ts`). */
export const mailStates = {
  async open(_ctx: Pick<OrgContext, "orgId">): Promise<MailState> {
    return mailState;
  },
};
