import type { OrgContext } from "@crm/core";
import { createGmailConnector } from "@crm/core/mail/gmail";
import {
  chargeMailboxReceive,
  createGoogleReceiveHandler,
  createPostgresCredentialStore,
  enableMailboxReceiving,
  enqueueMailboxReceiving,
  hasConnectedReceivingMailboxes,
  recoverMailboxReceiving,
} from "@crm/core/mail/storage";
import { mailboxOwnerKey } from "@crm/core/mail/types";
import { jobQueue } from "@/server/automation/queue";
import { googleMailConfig } from "./google-connection";
import { mailStates } from "./state";

export function googleReceiveConnector(orgId: string) {
  const options = googleMailConfig();
  if (!options) return null;
  return createGmailConnector({
    ...options,
    credentials: createPostgresCredentialStore(orgId),
    chargeRead: chargeMailboxReceive,
  });
}

export function googleReceiveHandler() {
  return googleMailConfig() && createGoogleReceiveHandler({ connectorFor: googleReceiveConnector });
}

export async function recoverGoogleReceiving(orgId: string) {
  if (googleMailConfig()) await recoverMailboxReceiving(jobQueue, orgId);
}

export const receivingWorker = {
  wake: () => {},
};

export async function shouldRunReceivingWorker() {
  return Boolean(googleMailConfig() && (await hasConnectedReceivingMailboxes()));
}

export async function requestGoogleReceiving(ctx: OrgContext, enable = false) {
  if (ctx.sandboxOf || !googleMailConfig()) return;
  const { repository, queue } = await mailStates.open(ctx);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (box?.status !== "connected" || !box.credentialRef) return;
  const scheduled = await repository.transaction(
    ctx.orgId,
    mailboxOwnerKey(ctx.userId),
    async () => {
      if (enable) await enableMailboxReceiving(ctx.orgId, box.id, ctx.userId);
      return enqueueMailboxReceiving(queue, ctx.orgId, box.id, ctx.userId, true);
    },
  );
  if (scheduled) receivingWorker.wake();
}
