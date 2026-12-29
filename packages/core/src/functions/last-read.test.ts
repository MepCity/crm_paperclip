import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppError } from "../errors";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { LastRead } from "../records/last-read";
import type { OrgContext } from "../tenancy/types";
import { recordGate } from "./records";

type Row = { id?: string; Quantity: number };
type Answer = { value?: Record<string, unknown> & { id: string }; error?: { code: string } };
type Ask = (...request: unknown[]) => Promise<Answer>;

const context = (orgId: string, userId: string): OrgContext => ({
  ...{ orgId, orgSlug: "read", orgName: "Read", userId, role: "admin" },
});

/** The two ways code reaches records: a widget asks with one gate a call, a function runs in one. */
const ways: Record<string, (ctx: OrgContext) => Ask> = {
  widget: (ctx) => {
    const memory = new LastRead();
    return (...request) =>
      memory.ask(request, async (asked) =>
        JSON.parse(await gateOf(ctx).call(JSON.stringify(asked))),
      );
  },
  function: (ctx) => {
    const gate = gateOf(ctx, true);
    return async (...request) => JSON.parse(await gate.call(JSON.stringify(request)));
  },
};
const gateOf = (ctx: OrgContext, own = false) =>
  recordGate({
    person: async () => ctx,
    records: () => createFixtureRecordService(ctx),
    ...(own ? { functions: { resolve: async () => null, remember: () => {} } } : {}),
    describeError: async (_ctx, error: AppError) => ({ message: error.message }),
  });

describe.each(Object.keys(ways))("a record changed by somebody else, for a %s", (way) => {
  let ask: Ask;
  let others: ReturnType<typeof createFixtureRecordService>;
  beforeEach(() => {
    const orgId = randomUUID();
    ask = ways[way]?.(context(orgId, "me")) as Ask;
    others = createFixtureRecordService(context(orgId, "peer"));
  });

  it.each([
    ["Quotes", "Quoted_Items"],
    ["Sales_Orders", "Ordered_Items"],
    ["Purchase_Orders", "Purchase_Items"],
    ["Invoices", "Invoiced_Items"],
  ])("keeps the line items of both in %s", async (module, lines) => {
    const product = await others.create("Products", { Product_Name: "P", Unit_Price: 100 });
    const vendor = await others.create("Vendors", { Vendor_Name: "V" });
    const account = await others.create("Accounts", { Account_Name: "A" });
    const line = { Product_Name: { module: "Products", id: product.id }, List_Price: 100 };
    const { id } = await others.create(module, {
      Subject: "Demo",
      ...(module === "Purchase_Orders"
        ? { Vendor_Name: { module: "Vendors", id: vendor.id } }
        : { Account_Name: { module: "Accounts", id: account.id } }),
      [lines]: [
        { ...line, Quantity: 1 },
        { ...line, Quantity: 1 },
      ],
    } as RecordInput);
    const read = async () => {
      const { fields } = await others.get(module, id);
      return {
        quantities: (fields[lines] as unknown as Row[]).map(({ Quantity }) => Quantity),
        total: fields.Grand_Total,
      };
    };
    const change = (rows: unknown, index: number, Quantity: number) =>
      (rows as Row[]).map((row, at) => (at === index ? { ...row, Quantity } : row));

    const mine = (await ask("get", module, id)).value?.[lines];
    const theirs = (await others.get(module, id)).fields[lines];
    await others.update(module, id, { [lines]: change(theirs, 0, 5) } as RecordInput);
    // Another field first: its answer holds the new lines, the code still has the old ones.
    expect((await ask("update", module, id, { Subject: "Mine" })).error).toBeUndefined();
    const first = await ask("update", module, id, { [lines]: change(mine, 1, 7) });
    expect(first.error).toBeUndefined();
    expect(await read()).toEqual({ quantities: [5, 7], total: 1200 });
    // Once more, from its old copy.
    await ask("update", module, id, { [lines]: change(mine, 1, 8) });
    expect(await read()).toEqual({ quantities: [5, 8], total: 1300 });
    // The same line is a conflict, and to write over has to be said.
    const late = change(mine, 0, 2);
    expect((await ask("update", module, id, { [lines]: late })).error?.code).toBe("record_changed");
    expect(await read()).toEqual({ quantities: [5, 8], total: 1300 });
    // The answer of its own write is as good as a read.
    await ask("update", module, id, { [lines]: change(first.value?.[lines], 1, 6) });
    expect(await read()).toEqual({ quantities: [5, 6], total: 1100 });
    await others.update(module, id, { [lines]: change(theirs, 0, 9) } as RecordInput);
    await ask("update", module, id, { [lines]: late }, { seen: null });
    expect(await read()).toEqual({ quantities: [2, 1], total: 300 });
  });

  it("is reported for a field it read, and written over where it read nothing", async () => {
    const { id } = await others.create("Accounts", { Account_Name: "One", Phone: "1" });
    const phone = async () => (await others.get("Accounts", id)).fields.Phone;
    expect((await ask("update", "Accounts", id, { Phone: "2" })).error).toBeUndefined();
    await others.update("Accounts", id, { Phone: "3" });
    expect((await ask("update", "Accounts", id, { Phone: "4" })).error?.code).toBe(
      "record_changed",
    );
    expect(await phone()).toBe("3");
    const query = { where: [{ field: "Account_Name", comparator: "equal", value: "One" }] };
    await ask("search", "Accounts", { ...query, fields: ["Phone"] });
    await others.update("Accounts", id, { Phone: "5", Account_Name: "Two" });
    expect((await ask("update", "Accounts", id, { Phone: "6" })).error?.code).toBe(
      "record_changed",
    );
    await ask("get", "Accounts", id);
    expect((await ask("update", "Accounts", id, { Phone: "6" })).error).toBeUndefined();
    expect(await phone()).toBe("6");
  });

  it("is not seen in its own writes, one after the other or at once", async () => {
    const made = await ask("create", "Accounts", { Account_Name: "One", Phone: "1" });
    const id = made.value?.id ?? "";
    for (const Phone of ["2", "3", null, "4"])
      expect((await ask("update", "Accounts", id, { Phone })).error).toBeUndefined();
    const reads = ask("get", "Accounts", id);
    const answers = await Promise.all([
      reads,
      ...["5", "6", "7"].map((Phone) => ask("update", "Accounts", id, { Phone })),
    ]);
    expect(answers.filter(({ error }) => error)).toEqual([]);
    expect((await ask("update", "Accounts", id, { Phone: "8" })).error).toBeUndefined();
    expect((await others.get("Accounts", id)).fields.Phone).toBe("8");
  });
});

describe("what is remembered", () => {
  const record = (id: string, Note = "x") => ({ value: { id, Note } });
  const seenBy = async (memory: LastRead, id: string) => {
    const send = vi.fn(async (_request: readonly unknown[]) => ({ error: {} }));
    await memory.ask(["update", "Leads", id, { Note: "y" }], send);
    return send.mock.calls[0]?.[0][4];
  };

  it("is bounded in number and size; the oldest goes first", async () => {
    const memory = new LastRead({ records: 2, size: 1_000 });
    for (const id of ["1", "2", "3"])
      await memory.ask(["get", "Leads", id], async () => record(id));
    expect(await seenBy(memory, "1")).toBeUndefined();
    expect(await seenBy(memory, "3")).toEqual({ seen: { Note: "x" } });
    await memory.ask(["get", "Leads", "4"], async () => record("4", "x".repeat(960)));
    expect(await seenBy(memory, "3")).toBeUndefined();
    await memory.ask(["get", "Leads", "5"], async () => record("5", "x".repeat(2_000)));
    expect(await seenBy(memory, "5")).toBeUndefined();
  });

  it("is not set back by an answer older than its own write", async () => {
    const memory = new LastRead();
    let answer = (_: object) => {};
    const slow = memory.ask(
      ["get", "Leads", "1"],
      () => new Promise<object>((done) => (answer = done)),
    );
    await memory.ask(["update", "Leads", "1", { Note: "b" }], async () => record("1", "b"));
    answer(record("1", "a"));
    await slow;
    expect(await seenBy(memory, "1")).toEqual({ seen: { Note: "b" } });
  });

  it("holds the rows the code added and leaves out those of others", async () => {
    const memory = new LastRead();
    const [a, b, own, other] = ["a", "b", "own", "other"].map((id) => ({ id, Item: id }));
    await memory.ask(["get", "Leads", "1"], async () => ({ value: { id: "1", Rows: [a, b] } }));
    const send = vi.fn(async (_request: readonly unknown[]) => ({
      value: { id: "1", Rows: [a, own, other] },
    }));
    await memory.ask(["update", "Leads", "1", { Rows: [a, { Item: "own" }] }], send);
    await memory.ask(["update", "Leads", "1", { Rows: [] }], send);
    expect(send.mock.calls.map(([request]) => request[4])).toEqual([
      { seen: { Rows: [a, b] } },
      { seen: { Rows: [a, own] } },
    ]);
  });
});
