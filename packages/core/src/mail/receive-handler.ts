import { type HandlerContext, JobExecutionError } from "../jobs";
import type { createGmailConnector } from "./connectors/gmail/gmail-connector";
import { ConnectorError } from "./connectors/gmail/port";
import { httpStatus, type ReceiveProgress } from "./connectors/gmail/receive";
import {
  commitReceivedMessage,
  gmailMessagesAfter,
  knownGmailMessage,
  loadReceivingMailbox,
  updateReceiving,
} from "./postgres-receive";
import { MAIL_SYNC_JOB_KIND } from "./sync";

const POLL_MS = 120_000;
const PIECE_MS = 35_000;
const MESSAGES_PER_PIECE = 8;

type Connector = ReturnType<typeof createGmailConnector>;
type ReceiveHandlerOptions = {
  connectorFor(organizationId: string): Connector | null;
};

export function createGoogleReceiveHandler({ connectorFor }: ReceiveHandlerOptions) {
  const load = (c: HandlerContext) =>
    loadReceivingMailbox(c.organizationId, c.job.payload.mailboxId ?? "");
  return {
    kind: MAIL_SYNC_JOB_KIND,
    version: 1,
    async isCurrent(c: HandlerContext) {
      return Boolean(connectorFor(c.organizationId) && (await load(c)));
    },
    async run(c: HandlerContext) {
      const connector = connectorFor(c.organizationId);
      const box = connector && (await load(c));
      if (!connector || !box) return;
      if (box.retryAt > Date.now()) return { runAt: box.retryAt };

      const signal = AbortSignal.any([c.signal, AbortSignal.timeout(PIECE_MS)]);
      const namespace = `${box.id}:${box.account}`;
      let progress = box.progress;
      try {
        if (!progress) {
          progress = await connector.receiveStart(box, Date.now(), signal);
          await updateReceiving(c, box, progress);
        }
        const apply = async (id: string, next: ReceiveProgress) => {
          await c.checkpoint();
          let labels: string[] = [];
          let mapped: Awaited<ReturnType<Connector["receiveContent"]>> | undefined;
          let skipped = false;
          try {
            if (await knownGmailMessage(box, id)) {
              labels = await connector.receiveLabels(box, id, signal);
            } else {
              await c.checkpoint();
              mapped = await connector.receiveContent(box, id, signal);
              if (mapped) {
                // Namespace provider IDs by grant address; the durable mailbox itself keeps its id.
                mapped.thread.id = `${namespace}:${mapped.thread.providerThreadKey}`;
                mapped.thread.providerThreadKey = `${box.account}:${mapped.thread.providerThreadKey}`;
                mapped.message.id = `${namespace}:${id}`;
              }
            }
          } catch (error) {
            if (!(error instanceof ConnectorError) || error.code !== "permanent") throw error;
            skipped = httpStatus(error) !== 404;
          }
          await c.checkpoint();
          await commitReceivedMessage(
            c,
            box,
            next,
            id,
            labels,
            mapped,
            skipped,
            progress?.edits?.[id],
          );
          progress = next;
        };

        if (progress.recoverScan) {
          const rows = await gmailMessagesAfter(
            box,
            progress.recoverAfter ?? "",
            MESSAGES_PER_PIECE,
          );
          for (const { id, providerId } of rows) {
            await apply(providerId, { ...progress, recoverAfter: id });
          }
          if (rows.length === MESSAGES_PER_PIECE) return { runAt: Date.now() };
          await updateReceiving(c, box, { cursor: progress.cursor });
          return { runAt: Date.now() };
        }
        if (!progress.ids) {
          try {
            await c.checkpoint();
            progress = await connector.receivePage(box, progress, signal);
            await updateReceiving(c, box, progress);
          } catch (error) {
            if (httpStatus(error) !== 404 || progress.windowStart !== undefined) throw error;
            progress = {
              ...(await connector.receiveStart(box, Date.now(), signal)),
              recoverAfter: "",
            };
            await updateReceiving(c, box, progress);
            return { runAt: Date.now() };
          }
        }

        for (const id of (progress.ids ?? []).slice(0, MESSAGES_PER_PIECE)) {
          const edits = progress.edits && { ...progress.edits };
          if (edits) delete edits[id];
          const next: ReceiveProgress = { ...progress, ids: progress.ids?.slice(1), edits };
          await apply(id, next);
          progress = next;
        }
        if (progress.ids?.length) return { runAt: Date.now() };
        if (progress.following) {
          await updateReceiving(c, box, {
            cursor: progress.cursor,
            windowStart: progress.windowStart,
            page: progress.following,
            recoverAfter: progress.recoverAfter,
          });
          return { runAt: Date.now() };
        }
        if (progress.windowStart !== undefined) {
          await updateReceiving(c, box, {
            cursor: progress.cursor,
            ...(progress.recoverAfter === undefined ? {} : { recoverScan: true }),
          });
          return { runAt: Date.now() };
        }
        await updateReceiving(
          c,
          box,
          { cursor: progress.head ?? progress.cursor },
          {
            complete: true,
          },
        );
        return { runAt: Date.now() + POLL_MS };
      } catch (error) {
        c.signal.throwIfAborted();
        if (error instanceof ConnectorError) {
          const current = await load(c);
          if (current?.credentialRef !== box.credentialRef || error.code === "disconnected") {
            return current ? { runAt: Date.now() } : undefined;
          }
          if (error.code === "auth_revoked") {
            await updateReceiving(c, box, progress, { expired: true });
            return;
          }
          // Persist provider waits separately so a page refresh cannot move the job ahead of them.
          const delay = Math.max(
            Math.min(15 * 60, 5 * 2 ** Math.min(box.failures, 8)),
            error.retryAfterSeconds ?? 0,
          );
          const runAt = Date.now() + delay * 1000;
          await updateReceiving(c, box, progress, { retryAt: runAt });
          return { runAt };
        }
        throw new JobExecutionError({ code: "transient", retryable: true }, error);
      }
    },
  };
}
