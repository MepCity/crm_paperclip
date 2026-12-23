import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { HOME_QUEUE_VIEW, type WorkQueue, type WorkQueueView } from "@crm/core/work-queues/types";
import { describe, expect, it, vi } from "vitest";
import { moved, openedQueue, queueRows, queueSections, workqueueHref } from "./layout";
import { countMadeQueues, loadMadeQueue } from "./made-queues";
import { parseQueueSort, queueSort } from "./sort";

const made = (id: string, module = "Vendors", viewId = "all"): WorkQueue => ({
  id,
  name: id,
  module,
  viewId,
});
const view = (id: string, queues: WorkQueueView["queues"] = []): WorkQueueView => ({
  id,
  name: id,
  sharing: { access: "only_me", userIds: [], roleIds: [] },
  queues,
  revision: 1,
  createdBy: "user",
  editable: true,
});
const none = { currentView: null, currentQueue: null };

describe("queue layout", () => {
  it("adds ready-made queues nobody placed yet, only to My Workqueue", () => {
    const ids = queueRows(view(HOME_QUEUE_VIEW, [made("a"), { ready: "deals" }])).map(
      (row) => row.id,
    );
    expect(ids).toContain("leads");
    expect(ids.slice(-2)).toEqual(["a", "deals"]);
    expect(ids).not.toContain("tasks");
    expect(new Set(ids).size).toBe(ids.length);
    expect(queueRows(view("v", [made("a")])).map((row) => row.id)).toEqual(["a"]);
    // A ready-made queue of a later or older release is skipped.
    expect(queueRows(view("v", [{ ready: "unknown" }]))).toEqual([]);
  });

  it("groups by module where the first queue of the module stands", () => {
    const rows = queueRows(view("v", [made("a", "Leads"), made("b"), made("c", "Leads")]));
    expect(
      queueSections(rows).map((item) => [item.module, item.rows.map((row) => row.id)]),
    ).toEqual([
      ["Leads", ["a", "c"]],
      ["Vendors", ["b"]],
    ]);
  });

  it("moves an item by one place and stops at both ends", () => {
    expect(moved(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moved(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });

  it("opens the address first, then the last choice, and names what is gone", () => {
    const views = [view(HOME_QUEUE_VIEW, [made("a")]), view("v", [made("b")])];
    const open = (address: { view?: string; queue?: string }, last = none) => {
      const { view, ...rest } = openedQueue(views, address, last);
      return { view: view.id, ...rest };
    };
    expect(open({})).toEqual({ view: "home", queue: "tasks" });
    expect(open({ queue: "a" })).toEqual({ view: "home", queue: "a" });
    expect(open({ view: "v" })).toEqual({ view: "v", queue: "b" });
    expect(open({ view: "v", queue: "calls" })).toEqual({ view: "v", queue: "calls" });
    const last = { currentView: "v", currentQueue: "b" };
    expect(openedQueue(views, {}, last)).toMatchObject({ view: { id: "v" }, queue: "b" });
    expect(openedQueue(views, { queue: "a" }, last)).toMatchObject({ view: { id: "home" } });
    expect(open({ view: "gone", queue: "b" })).toEqual({
      view: "home",
      queue: "tasks",
      missing: "view",
    });
    expect(open({ view: "v", queue: "gone" })).toEqual({
      view: "v",
      queue: "tasks",
      missing: "queue",
    });
  });

  it("keeps only what differs from the default in the address", () => {
    expect(workqueueHref("/w", { queue: "tasks" })).toBe("/w?queue=tasks");
    expect(
      workqueueHref("/w", {
        view: "v",
        queue: "a",
        period: "today",
        sort: { field: "Email", order: "desc" },
        page: 2,
      }),
    ).toBe("/w?view=v&queue=a&period=today&sort=-Email&page=2");
  });

  it("reads an order only for a column of the queue", () => {
    expect(parseQueueSort("-Email")).toEqual({ field: "Email", order: "desc" });
    expect(parseQueueSort("a b")).toBeUndefined();
    expect(parseQueueSort(["Email"])).toBeUndefined();
    expect(queueSort({ field: "Secret", order: "asc" }, [])).toEqual({});
  });
});

describe("made queues", () => {
  const service = () =>
    createFixtureRecordService(
      { orgId: randomUUID(), orgSlug: "made", orgName: "Made", userId: "user", role: "admin" },
      { listMemberIds: async () => ["user"] },
    );

  it("pages and sorts through the list of the module", async () => {
    const records = service();
    const all = (await records.listViews("Vendors"))[0]?.id ?? "";
    const load = (page: number, field: string) =>
      loadMadeQueue(records, () => true, made("a", "Vendors", all), page, { field, order: "asc" });
    const first = await load(1, "Vendor_Name");
    if ("problem" in first) throw new Error(first.problem);
    expect(first.count).toBe(30);
    expect(first.result.records[0]?.fields.Vendor_Name).toBe("Vendor 001");
    expect(first.result.moreRecords).toBe(true);
    const last = await load(3, "Vendor_Name");
    if ("problem" in last) throw new Error(last.problem);
    expect(last.result.records.at(-1)?.fields.Vendor_Name).toBe("Vendor 030");
    expect(last.result.moreRecords).toBe(false);
  });

  it("counts a list view once, however many queues show it, and never a closed module", async () => {
    const records = service();
    const [all, next] = await records.listViews("Vendors");
    const count = vi.spyOn(records, "count");
    const counts = await countMadeQueues(records, (module) => module !== "Leads", [
      made("a", "Vendors", all?.id),
      made("b", "Vendors", all?.id),
      made("c", "Vendors", next?.id),
      made("d", "Leads", "any"),
      made("e", "Vendors", "gone"),
    ]);
    expect(counts).toEqual({ a: 30, b: 30, c: expect.any(Number), d: null, e: null });
    expect(count.mock.calls.map(([module]) => module)).toEqual(["Vendors", "Vendors", "Vendors"]);
  });

  it("lets an unexpected failure through instead of calling the list view gone", async () => {
    const records = service();
    vi.spyOn(records, "getView").mockRejectedValue(new Error("broken"));
    await expect(loadMadeQueue(records, () => true, made("a"), 1)).rejects.toThrow("broken");
  });
});
