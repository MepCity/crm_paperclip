import type { OrgContext } from "@crm/core";
import type { RecordApprovalAction } from "@crm/core/approvals/record-actions";
import type { RecordHistoryEvent, RecordHistoryService } from "@crm/core/records";
import { expect, test } from "vitest";
import { withApprovalEvents } from "./approval-timeline";

const at = (hour: number) => `2026-12-23T${String(hour).padStart(2, "0")}:00:00.000Z`;
const change = (hour: number) =>
  ({
    id: `change-${hour}`,
    occurredAt: at(hour),
    subject: { module: "Leads", recordId: "1" },
  }) as RecordHistoryEvent;
const step = (hour: number): RecordApprovalAction => ({
  id: `step-${hour}`,
  kind: "approval",
  action: "approved",
  processName: "Discounts",
  actor: { id: "u", name: "Ada" },
  targetName: null,
  comment: null,
  actedAt: at(hour),
});

/** Two history pages: 9 and 7, then 3 and 1. */
const history: RecordHistoryService = {
  list: async (_module, _record, query) =>
    query.pageToken === "two"
      ? { events: [change(3), change(1)], moreRecords: false, nextPageToken: null }
      : { events: [change(9), change(7)], moreRecords: true, nextPageToken: "two" },
};
const merged = withApprovalEvents({} as OrgContext, history, async () => [
  step(10),
  step(8),
  step(5),
  step(0),
]);

test("each page takes the approval steps of its own stretch of time, none twice", async () => {
  const first = await merged.list("Leads", "1", { perPage: 2 });
  expect(first.events.map((event) => event.id)).toEqual([
    "step-10",
    "change-9",
    "step-8",
    "change-7",
  ]);
  const second = await merged.list("Leads", "1", { perPage: 2, pageToken: first.nextPageToken });
  expect(second.events.map((event) => event.id)).toEqual([
    "step-5",
    "change-3",
    "change-1",
    "step-0",
  ]);
  expect(second.nextPageToken).toBeNull();
});

test("the timeline filters apply to approval steps too", async () => {
  const other = await merged.list("Leads", "1", { perPage: 2, actorId: "someone-else" });
  expect(other.events.map((event) => event.id)).toEqual(["change-9", "change-7"]);
});
