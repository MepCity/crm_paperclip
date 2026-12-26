import type { OrgContext } from "@crm/core";
import {
  type RecordApprovalAction,
  recordApprovalActions,
} from "@crm/core/approvals/record-actions";
import type {
  RecordHistoryEvent,
  RecordHistoryQuery,
  RecordHistoryService,
} from "@crm/core/records";

/** Splits our page token from the history's: the time the previous page reached down to. */
const SEPARATOR = "~";

function toEvent(
  action: RecordApprovalAction,
  module: string,
  recordId: string,
): RecordHistoryEvent {
  const record = { module, recordId };
  return {
    id: action.id,
    schemaVersion: 1,
    stream: record,
    subject: record,
    kind: "approval_action",
    // An automatic approval has no person behind it.
    actor: action.actor ?? { id: "", name: "" },
    occurredAt: action.actedAt,
    sequence: 0,
    operationId: action.id,
    ordinal: 0,
    source: "manual",
    mechanism: null,
    changes: [],
    payload: {
      process: action.processName,
      processKind: action.kind,
      action: action.action,
      ...(action.rulePosition ? { rulePosition: String(action.rulePosition) } : {}),
      ...(action.stageName ? { stage: action.stageName } : {}),
      ...(action.targetName ? { target: action.targetName } : {}),
      ...(action.comment ? { comment: action.comment } : {}),
    },
  };
}

const matches = (event: RecordHistoryEvent, query: RecordHistoryQuery) =>
  (!query.modules?.length || query.modules.includes(event.subject.module)) &&
  (!query.sources?.length || query.sources.includes(event.source)) &&
  (query.actorId == null || event.actor.id === query.actorId) &&
  (query.from == null || Date.parse(event.occurredAt) >= Date.parse(query.from)) &&
  (query.to == null || Date.parse(event.occurredAt) < Date.parse(query.to));

/**
 * Adds a record's approval steps to its history, newest first. Approvals live in the database
 * and history in the record store, so each page takes the steps that fall in its stretch of time.
 */
export function withApprovalEvents(
  ctx: OrgContext,
  history: RecordHistoryService,
  actionsOf = recordApprovalActions,
): RecordHistoryService {
  return {
    async list(module, recordId, query) {
      const [inner, bound] = query.pageToken?.split(SEPARATOR) ?? [];
      // The history authorizes the record; nothing else is read before it has answered.
      const page = await history.list(module, recordId, { ...query, pageToken: inner ?? null });
      const upper = bound ? Date.parse(bound) : Number.POSITIVE_INFINITY;
      const oldest = page.events.at(-1);
      const lower = page.moreRecords && oldest ? Date.parse(oldest.occurredAt) : null;
      const steps = (await actionsOf(ctx, module, recordId))
        .map((action) => toEvent(action, module, recordId))
        .filter((event) => {
          const at = Date.parse(event.occurredAt);
          return at < upper && (lower === null || at >= lower) && matches(event, query);
        });
      const events: RecordHistoryEvent[] = [];
      let next = 0;
      for (const event of page.events) {
        for (
          let step = steps[next];
          step && step.occurredAt > event.occurredAt;
          step = steps[next]
        ) {
          events.push(step);
          next += 1;
        }
        events.push(event);
      }
      events.push(...steps.slice(next));
      return {
        events,
        moreRecords: page.moreRecords,
        nextPageToken:
          page.nextPageToken && lower !== null
            ? `${page.nextPageToken}${SEPARATOR}${new Date(lower).toISOString()}`
            : page.nextPageToken,
      };
    },
  };
}
