import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addTestFields, fieldBase } from "../customization/test-fields";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { LastRead } from "../records/last-read";
import type { OrgContext } from "../tenancy/types";
import {
  type Answer,
  type Ask,
  bare,
  context,
  dice,
  option,
  type Records,
  type Row,
  ways,
} from "./code-ways";
import type { FunctionRecords } from "./records";

const documents = {
  Quotes: "Quoted_Items",
  Sales_Orders: "Ordered_Items",
  Purchase_Orders: "Purchase_Items",
  Invoices: "Invoiced_Items",
};
const everyDocument = Object.entries(documents);

/** A document with lines of these quantities at 100 each. */
async function makeDocument(records: Records, module: string, quantities: number[]) {
  const lines = documents[module as keyof typeof documents];
  const product = await records.create("Products", { Product_Name: "P", Unit_Price: 100 });
  const vendor = await records.create("Vendors", { Vendor_Name: "V" });
  const account = await records.create("Accounts", { Account_Name: "A" });
  const line = { Product_Name: { module: "Products", id: product.id }, List_Price: 100 };
  const { id } = await records.create(module, {
    Subject: "Demo",
    ...(module === "Purchase_Orders"
      ? { Vendor_Name: { module: "Vendors", id: vendor.id } }
      : { Account_Name: { module: "Accounts", id: account.id } }),
    [lines]: quantities.map((Quantity) => ({ ...line, Quantity })),
  } as RecordInput);
  return { id, lines, line };
}
const change = (rows: unknown, index: number, Quantity: number) =>
  (rows as Row[]).map((row, at) => (at === index ? { ...row, Quantity } : row));

describe.each(Object.keys(ways))("a record changed by somebody else, for a %s", (way) => {
  let ask: Ask;
  let ctx: OrgContext;
  let others: Records;
  beforeEach(() => {
    ctx = context(randomUUID(), "me");
    ask = ways[way]?.(ctx) as Ask;
    others = createFixtureRecordService({ ...ctx, userId: "peer" });
  });
  const refused = async (work: Promise<Answer>) => (await work).error?.code;

  describe.each(everyDocument)("%s", (module, lines) => {
    let id: string;
    let line: Row;
    const open = async (...quantities: number[]) => {
      ({ id, line } = await makeDocument(others, module, quantities));
      return (await ask("get", module, id)).value?.[lines] as Row[];
    };
    const lineRows = (record?: object) => ((record as Row)[lines] ?? []) as Row[];
    const read = async () => {
      const { fields } = await others.get(module, id);
      const rows = fields[lines] as unknown as Row[];
      return [rows.map(({ Quantity }) => Quantity), fields.Grand_Total];
    };
    const theirs = async (index: number, quantity: number) => {
      const rows = change((await others.get(module, id)).fields[lines], index, quantity);
      await others.update(module, id, { [lines]: rows } as RecordInput);
    };
    const save = (rows: unknown, ...more: unknown[]) =>
      ask("update", module, id, { [lines]: rows }, ...more);

    it("keeps the lines of both, from the first copy and from the answer", async () => {
      const mine = await open(1, 1);
      await theirs(0, 5);
      // Another field first: its answer holds the new lines, the code still has the old ones.
      expect(await refused(ask("update", module, id, { Subject: "Mine" }))).toBeUndefined();
      const first = await save(change(mine, 1, 7));
      expect(await read()).toEqual([[5, 7], 1200]);
      await save(change(mine, 1, 8));
      expect(await read()).toEqual([[5, 8], 1300]);
      // The same line is a conflict from the old copy, and to write over has to be said.
      expect(await refused(save(change(mine, 0, 2)))).toBe("record_changed");
      expect(await read()).toEqual([[5, 8], 1300]);
      // The answer told what the others did, so it can be changed.
      expect(await refused(save(change(first.value?.[lines], 0, 6)))).toBeUndefined();
      expect(await read()).toEqual([[6, 7], 1300]);
      await theirs(0, 9);
      await save(change(mine, 0, 2), { seen: null });
      expect(await read()).toEqual([[2, 1], 300]);
    });

    it("keeps them when the code puts its copy in another order", async () => {
      const mine = await open(1, 2);
      await theirs(0, 5);
      const turned = mine.toReversed().map((row, at) => ({ ...row, Sequence_Number: at + 1 }));
      expect(await refused(save(turned))).toBeUndefined();
      expect(await read()).toEqual([[2, 5], 700]);
      expect(await refused(save(change(turned, 0, 8)))).toBeUndefined();
      expect(await read()).toEqual([[8, 5], 1300]);
    });

    it("keeps what two writes at once change, and what others changed before them", async () => {
      const mine = await open(1, 2, 3);
      await theirs(2, 9);
      const saves = await Promise.all([save(change(mine, 0, 5)), save(change(mine, 1, 6))]);
      expect(saves.map(({ error }) => error)).toEqual([undefined, undefined]);
      expect(await read()).toEqual([[5, 6, 9], 2000]);
      // The same line twice at once: one of them would be lost.
      expect(
        (await Promise.all([save(change(mine, 0, 7)), save(change(mine, 0, 8))])).map(
          ({ error }) => error?.code,
        ),
      ).toEqual([undefined, "record_changed"]);
    });

    it("lets the answer of an update be changed anywhere", async () => {
      const mine = await open(1, 1);
      await theirs(0, 5);
      const rows = (await others.get(module, id)).fields[lines] as unknown as Row[];
      await others.update(module, id, { [lines]: [...rows, { ...line, Quantity: 9 }] } as never);
      const answer = (await save(change(mine, 1, 3))).value?.[lines];
      expect(await read()).toEqual([[5, 3, 9], 1700]);
      const next = (await save(change(answer, 0, 6))).value?.[lines];
      expect(await refused(save(change(next, 2, 8)))).toBeUndefined();
      expect(await read()).toEqual([[6, 3, 8], 1700]);
    });

    it("does not take computed totals for somebody's change", async () => {
      const mine = await open(1, 1);
      const { value = null } = await ask("get", module, id);
      await theirs(0, 5);
      const { Grand_Total, Sub_Total } = value as Row;
      expect(
        await refused(
          ask("update", module, id, { [lines]: change(mine, 1, 7), Grand_Total, Sub_Total }),
        ),
      ).toBeUndefined();
      expect(await read()).toEqual([[5, 7], 1200]);
    });

    it("compares an amount and a percentage of discount as one value", async () => {
      await open(3);
      const discount = async () => {
        const { Discount, Discount_Percentage, Grand_Total } = (await others.get(module, id))
          .fields;
        return [Discount, Discount_Percentage ?? null, Grand_Total];
      };
      await others.update(module, id, { Discount: 15 });
      await ask("get", module, id);
      await others.update(module, id, { Discount: 35 });
      expect(await refused(ask("update", module, id, { Discount_Percentage: 20 }))).toBe(
        "record_changed",
      );
      expect(await discount()).toEqual([35, null, 265]);
      await ask("get", module, id);
      await others.update(module, id, { Discount_Percentage: 10 });
      expect(await refused(ask("update", module, id, { Discount: 5 }))).toBe("record_changed");
      expect(await discount()).toEqual([30, 10, 270]);
      const { value } = await ask("get", module, id);
      // The record as the last argument names the other half too.
      expect(await refused(ask("update", module, id, { Discount: 5 }, { seen: value }))).toBe(
        undefined,
      );
      expect(await discount()).toEqual([5, null, 295]);
    });

    it("compares the half of a discount that was read", async () => {
      const discount = async () => {
        const { Discount, Discount_Percentage } = (await others.get(module, id)).fields;
        return [Discount, Discount_Percentage ?? null];
      };
      const find = (field: string) => ask("search", module, { fields: [field] });
      const set = (values: object) => refused(ask("update", module, id, values));
      // Read half, its change by somebody else, what the code writes, what stays.
      for (const [half, theirs, mine, stays] of [
        ["Discount", { Discount_Percentage: 10 }, { Discount: 5 }, [30, 10]],
        ["Discount", { Discount: 35 }, { Discount_Percentage: 20 }, [35, null]],
        ["Discount_Percentage", { Discount_Percentage: 10 }, { Discount: 5 }, [30, 10]],
        ["Discount_Percentage", { Discount_Percentage: 10 }, { Discount_Percentage: 20 }, [30, 10]],
      ] as const) {
        ctx = context(randomUUID(), "me");
        ask = ways[way]?.(ctx) as Ask;
        others = createFixtureRecordService({ ...ctx, userId: "peer" });
        ({ id, line } = await makeDocument(others, module, [3]));
        await others.update(module, id, { Discount: 15 });
        await find(half);
        await others.update(module, id, theirs);
        expect([half, mine, await set(mine)]).toEqual([half, mine, "record_changed"]);
        expect(await discount()).toEqual(stays);
        await find(half);
        expect(await set(mine)).toBeUndefined();
      }
    });

    it("does not mix the half of a discount that is named, or read last, with another reading", async () => {
      await open(3);
      const discount = async () => {
        const { Discount, Discount_Percentage } = (await others.get(module, id)).fields;
        return [Discount, Discount_Percentage ?? null];
      };
      const half = async () =>
        (await ask("search", module, { fields: ["Discount"] })).value?.records[0];
      await others.update(module, id, { Discount: 15 });
      const old = await half();
      await others.update(module, id, { Discount_Percentage: 10 });
      await ask("get", module, id);
      expect(await refused(ask("update", module, id, { Discount: 5 }, { seen: old }))).toBe(
        "record_changed",
      );
      expect(await discount()).toEqual([30, 10]);
      const now = { seen: { Discount: 30 } };
      expect(await refused(ask("update", module, id, { Discount: 5 }, now))).toBeUndefined();
      expect(await discount()).toEqual([5, null]);
      // The percentage it knows is from before; the amount it has just read is not.
      await others.update(module, id, { Discount_Percentage: 20 });
      await half();
      expect(await refused(ask("update", module, id, { Discount: 7 }))).toBeUndefined();
      expect(await discount()).toEqual([7, null]);
    });

    it("is reported for lines made anew, until the code says what it saw", async () => {
      await open(1, 1);
      await theirs(0, 5);
      const { value } = await ask("get", module, id);
      const rows = lineRows(value).map(({ id, Product_Name, List_Price, Quantity }) => ({
        ...{ id, Product_Name, List_Price, Quantity },
      }));
      // They can come from the first copy just as well.
      expect(await refused(save(change(rows, 0, 6)))).toBe("record_changed");
      expect(await refused(save(change(rows, 0, 6), { seen: value }))).toBeUndefined();
      expect(await read()).toEqual([[6, 1], 700]);
    });
  });

  it("is reported for a field it read, and written over where it read nothing", async () => {
    const { id } = await others.create("Accounts", { Account_Name: "One", Phone: "1" });
    const phone = async () => (await others.get("Accounts", id)).fields.Phone;
    const set = (Phone: string, ...more: unknown[]) =>
      refused(ask("update", "Accounts", id, { Phone }, ...more));
    expect(await set("2")).toBeUndefined();
    await others.update("Accounts", id, { Phone: "3" });
    expect(await set("4")).toBe("record_changed");
    expect(await phone()).toBe("3");
    await ask("get", "Accounts", id);
    expect(await set("4")).toBeUndefined();
    // A record read without the field does not say that the field was empty.
    const { value } = await ask("search", "Accounts", { fields: ["Account_Name"] });
    const [found] = value?.records.filter((record) => record.id === id) ?? [];
    expect(found).not.toHaveProperty("Phone");
    expect(await set("5", { seen: found })).toBeUndefined();
    await others.update("Accounts", id, { Phone: "6" });
    expect(await set("7", { seen: found })).toBe("record_changed");
    expect(await phone()).toBe("6");
  });

  it("is reported for a record that only a search found", async () => {
    const { id } = await others.create("Accounts", { Account_Name: "One", Phone: "1" });
    await ask("search", "Accounts", {
      ...{ where: [{ field: "Account_Name", comparator: "equal", value: "One" }] },
      fields: ["Phone"],
    });
    await others.update("Accounts", id, { Phone: "2" });
    expect(await refused(ask("update", "Accounts", id, { Phone: "3" }))).toBe("record_changed");
  });

  it("is told apart from its own writes, one after the other or at once", async () => {
    const made = await ask("create", "Accounts", { Account_Name: "One", Phone: "1" });
    const id = made.value?.id ?? "";
    const set = (values: object) => refused(ask("update", "Accounts", id, values));
    for (const Phone of ["2", "3", null, "4"]) expect(await set({ Phone })).toBeUndefined();
    const answers = await Promise.all([
      ask("get", "Accounts", id).then(({ error }) => error),
      ...["5", "6", "7"].map((Phone) => set({ Phone })),
    ]);
    expect(answers.filter(Boolean)).toEqual([]);
    expect((await others.get("Accounts", id)).fields.Phone).toBe("7");
    expect(await set({ Phone: "8" })).toBeUndefined();
    // The answer of the first write tells of theirs, but the second was sent before it came.
    await others.update("Accounts", id, { Phone: "9" });
    expect(await Promise.all([set({ Description: "x" }), set({ Phone: "10" })])).toEqual([
      undefined,
      "record_changed",
    ]);
    expect((await others.get("Accounts", id)).fields.Phone).toBe("9");
  });

  it("is not lost behind a blank row", async () => {
    const { id } = await withRows(ctx, others, [{ Item: "A" }]);
    const mine = (await ask("get", "Accounts", id)).value?.Rows as Row[];
    await others.update("Accounts", id, { Rows: [...mine.map(bare), { Item: "B" }] as never });
    for (const _ of [1, 2])
      expect(await refused(ask("update", "Accounts", id, { Rows: [...mine, {}] }))).toBeUndefined();
    const { Rows } = (await others.get("Accounts", id)).fields;
    expect((Rows as unknown as Row[]).map(({ Item }) => Item)).toEqual(["A", "B"]);
  });

  it("is not lost in a list of plain values either", async () => {
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...fieldBase, apiName: "Choices", label: "Choices", dataType: "multiselectpicklist" },
        ...{ acceptsJsonArray: true, picklist: "abc".split("").map(option) },
      },
    ]);
    const { id } = await others.create("Accounts", { Account_Name: "One", Choices: ["a"] });
    await ask("get", "Accounts", id);
    await others.update("Accounts", id, { Choices: ["a", "b"] });
    await ask("update", "Accounts", id, { Phone: "1" });
    const add = (more = {}) =>
      refused(ask("update", "Accounts", id, { Choices: ["a", "c"] }, more));
    expect(await add()).toBe("record_changed");
    // Back to what was read first, but the code can have the list from in between.
    await others.update("Accounts", id, { Choices: ["a"] });
    const { value } = await ask("get", "Accounts", id);
    expect(await add()).toBe("record_changed");
    expect((await others.get("Accounts", id)).fields.Choices).toEqual(["a"]);
    expect(await add({ seen: value })).toBeUndefined();
  });

  it("is not lost in a list of links, with its marks or without", async () => {
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...fieldBase, apiName: "People", label: "People", dataType: "multiselectlookup" },
        ...{ acceptsJsonArray: true, massUpdate: false, lookup: { module: "Contacts" } },
        relatedLabel: "Accounts",
      },
    ]);
    const link = async (Last_Name: string) => ({
      ...{ module: "Contacts", id: (await others.create("Contacts", { Last_Name })).id },
    });
    const [a, b, c] = [await link("A"), await link("B"), await link("C")];
    const { id } = await others.create("Accounts", { Account_Name: "One", People: [a] as never });
    const people = async () =>
      ((await others.get("Accounts", id)).fields.People as unknown as Row[]).map((row) => row.id);
    const set = (rows: unknown) => refused(ask("update", "Accounts", id, { People: rows }));
    const mine = (await ask("get", "Accounts", id)).value?.People as Row[];
    await others.update("Accounts", id, { People: [a, b] as never });
    await ask("get", "Accounts", id);
    for (const rows of [mine, mine.map(bare)])
      expect(await set([...rows, c])).toBe("record_changed");
    expect(await people()).toEqual([a.id, b.id]);
    const now = (await ask("get", "Accounts", id)).value?.People as Row[];
    expect(await set([...now, c])).toBeUndefined();
    expect(await people()).toEqual([a.id, b.id, c.id]);
  });

  it("treats a text field as text, whatever it is called", async () => {
    await addTestFields(
      ctx,
      "Accounts",
      Object.values(documents).map((apiName) => ({
        ...{ ...fieldBase, apiName, label: apiName, dataType: "text" as const, maxLength: 50 },
      })),
    );
    const { id } = await others.create("Accounts", { Account_Name: "One" });
    for (const [, name] of everyDocument)
      for (const text of ["a", "b"])
        expect(await refused(ask("update", "Accounts", id, { [name]: text }))).toBeUndefined();
  });
});

async function withRows(ctx: OrgContext, records: Records, rows: Row[]) {
  await addTestFields(ctx, "Accounts", [
    {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
      ...{ apiName: "Rows", label: "Rows", dataType: "subform" },
      subform: {
        ...{ type: "standard", maxRows: 50, reorder: true },
        columns: [
          { apiName: "Item", label: "Item", dataType: "text" },
          { apiName: "Count", label: "Count", dataType: "integer" },
        ],
      },
    },
  ]);
  return records.create("Accounts", { Account_Name: "One", Rows: rows as never });
}

describe("what only a function reads", () => {
  it("counts when it comes as a related record, and not when the answer was refused", async () => {
    const ctx = context(randomUUID(), "me");
    const others = createFixtureRecordService({ ...ctx, userId: "peer" });
    const ask = ways.function?.(ctx) as Ask;
    const account = await others.create("Accounts", { Account_Name: "One" });
    const long = "ş".repeat(30_000);
    const contacts = [];
    for (let index = 0; index < 100; index++)
      contacts.push(
        await others.create("Contacts", {
          ...{ Last_Name: `C${index}`, Phone: "1", Description: long },
          Account_Name: { module: "Accounts", id: account.id },
        }),
      );
    const id = contacts[0]?.id ?? "";
    await ask("related", "Accounts", account.id, "Contacts", { fields: ["Phone"] });
    await others.update("Contacts", id, { Phone: "2" });
    const large = await ask("search", "Contacts", {
      ...{ fields: ["Phone", "Description"], perPage: 100 },
    });
    expect(large.error).toEqual({
      ...{ code: "too_large", message: expect.stringContaining("The answer is too large.") },
    });
    const { error } = await ask("update", "Contacts", id, { Phone: "3" });
    expect(error?.code).toBe("record_changed");
  });
});

describe("what is remembered", () => {
  const record = (id: string, Note = "x") => ({ value: { id, Note } });
  const seenBy = async (memory: LastRead, id: string) => {
    const send = vi.fn(async (_request: readonly unknown[]) => ({ error: {} }));
    await memory.ask(["update", "Leads", id, { Note: "y" }], send);
    return send.mock.calls[0]?.[0][4];
  };
  const get = (memory: LastRead, id: string, answer: object) =>
    memory.ask(["get", "Leads", id], async () => answer) as Promise<Answer>;

  it("is bounded in number and size; the oldest goes first", async () => {
    const memory = new LastRead({ records: 2, size: 4_000 });
    for (const id of ["1", "2", "3"]) await get(memory, id, record(id));
    expect(await seenBy(memory, "1")).toBeUndefined();
    expect(await seenBy(memory, "3")).toEqual({ seen: { Note: "x" } });
    await get(memory, "4", record("4", "x".repeat(3_000)));
    expect(await seenBy(memory, "3")).toBeUndefined();
    // One record too large for all of it is still written with what was read.
    await get(memory, "5", record("5", "z".repeat(9_000)));
    expect(await seenBy(memory, "4")).toBeUndefined();
    expect(await seenBy(memory, "5")).toEqual({ seen: { Note: "z".repeat(9_000) } });
  });

  it("does not grow with a record that others change all the time", async () => {
    const memory = new LastRead({ records: 10, size: 40_000 });
    for (let at = 0; at < 500; at++) await get(memory, "1", record("1", `${at}`.repeat(100)));
    expect(Reflect.get(memory, "size")).toBeLessThan(15_000);
  });

  it("does not take the last state for the only one after it forgot the others", async () => {
    const memory = new LastRead({ records: 10, size: 2_000 });
    const rows = (Item: string, Note = "") => ({
      value: { id: "1", Note, Rows: [{ id: "a", Item, $read: Item }] },
    });
    await get(memory, "1", rows("a"));
    await get(memory, "1", rows("b", "x".repeat(600)));
    const send = vi.fn(async (_request: readonly unknown[]) => ({ error: {} }));
    await memory.ask(["update", "Leads", "1", { Rows: [{ id: "a", Item: "c" }] }], send);
    expect(send.mock.calls[0]?.[0][4]).toEqual({ seen: { Rows: [{ id: "a" }] } });
  });

  it("is not taken for seen when the copy is older than the memory goes back", async () => {
    const memory = new LastRead({ records: 1, size: 40_000 });
    const rows = { value: { id: "1", Rows: [{ id: "a", Item: "a", $read: "h" }] } };
    const copy = (await get(memory, "1", rows)).value?.Rows;
    await get(memory, "2", record("2"));
    const send = vi.fn(async (_request: readonly unknown[]) => ({ error: {} }));
    await memory.ask(["update", "Leads", "1", { Rows: copy }], send);
    // Measured by nothing: the server reports every difference as a conflict.
    expect(send.mock.calls[0]?.[0].slice(3)).toEqual([
      { Rows: [{ id: "a", Item: "a" }] },
      { seen: { Rows: [{ id: "a" }] } },
    ]);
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

  it("survives a request that is none", async () => {
    const memory = new LastRead();
    const send = vi.fn(async () => ({ error: {} }));
    await memory.ask(["update", { toString: 0 }, "1", { Note: "y" }], send);
    await memory.ask(["update", "Leads"], send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

/**
 * Two people at one list of rows. The model knows only what the server held at each moment and
 * which moment every row of a copy comes from: from there it says what may not disappear.
 */
describe.each(Object.keys(ways))("many writes of two people at once, for a %s", (way) => {
  type Held = { rows: Row[]; from: Map<string, number>; since: number; late?: boolean };
  const modules = [...everyDocument, ["Accounts", "Rows"]] as const;

  it.each(modules)(
    "lose no change of the other one in %s",
    async (module, list) => {
      const isDocument = module in documents;
      const [text, count] = isDocument ? ["Description", "Quantity"] : ["Item", "Count"];
      const keyOf = (row: Row | undefined) =>
        row ? JSON.stringify([row[text] ?? null, row[count] ?? null]) : null;
      const tally = { writes: 0, conflicts: 0, merged: 0 };

      for (let seed = 1; seed <= 40; seed++) {
        const { below, chance } = dice(seed * 7919);
        const ctx = context(randomUUID(), "me");
        const mine = createFixtureRecordService(ctx);
        const others = createFixtureRecordService({ ...ctx, userId: "peer" });
        let extra: Row = {};
        let id: string;
        if (isDocument) {
          const made = await makeDocument(others, module, [1, 2, 3]);
          ({ id, line: extra } = made);
        } else
          ({ id } = await withRows(
            ctx,
            others,
            [1, 2, 3].map((n) => ({ [count]: n })),
          ));

        /** What the server held, one state after another, and who made it. */
        const states: { by: "me" | "peer"; rows: Map<string, string | null> }[] = [];
        const note = (by: "me" | "peer", rows: readonly Row[]) => {
          states.push({ by, rows: new Map(rows.map((row) => [row.id ?? "", keyOf(row)])) });
        };
        const at = (state: number, row: string) => states[state]?.rows.get(row) ?? null;
        const rowsOf = (record: { fields: object }) =>
          structuredClone(((record.fields as Record<string, unknown>)[list] ?? []) as Row[]);
        const current = async () => rowsOf(await others.get(module, id));
        note("peer", await current());
        /**
         * What the code goes by for a row of a copy: what the copy held, or what the code made of
         * that since. `told` ends this with the first change of the other one, also with one that
         * was taken back: the code may have seen it.
         */
        const known = (row: string, from: number, to: number, told = false) => {
          let value = at(from, row);
          for (let state = from + 1; state <= to; state++) {
            const [before, after] = [at(state - 1, row), at(state, row)];
            if (after === before) continue;
            if (states[state]?.by === "me" && before === value) value = after;
            else if (told) break;
          }
          return value;
        };

        const reads: number[] = [];
        const sent: { copy: Held; rows: Row[]; marked: boolean; since: number }[] = [];
        const problems: string[] = [];
        const spy: FunctionRecords = Object.assign(Object.create(mine), {
          get: async (...args: Parameters<Records["get"]>) => {
            const record = await mine.get(...args);
            reads.push(states.length - 1);
            return record;
          },
          update: async (name: string, key: string, input: RecordInput, options?: object) => {
            const lines = input[list] as unknown as Row[] | undefined;
            const write = lines ? sent.shift() : undefined;
            const before = states.length - 1;
            let refused: { code?: string; message?: string } | null = null;
            const record = await mine.update(name, key, input, options).catch((error) => {
              refused = error;
              return null;
            });
            note("me", await current());
            const after = states.length - 1;
            if (write && lines) {
              tally.writes++;
              const { copy, marked, since } = write;
              const given = new Map(lines.map((row) => [row.id ?? "", keyOf(row)]));
              const origin = (row: string) => copy.from.get(row) ?? copy.since;
              const rows = new Set([...given.keys(), ...(states[before]?.rows.keys() ?? [])]);
              for (const row of rows) {
                if (at(after, row) === at(before, row)) continue;
                // The one thing that may never happen.
                if (at(before, row) !== known(row, origin(row), before))
                  problems.push(`${row} was ${at(before, row)}, now ${at(after, row)}`);
              }
              // What the code did not know of when it sent this: theirs, and its own under way.
              const strange = [...rows].filter(
                (row) => at(before, row) !== known(row, origin(row), since, true),
              );
              const error = refused as { code?: string; message?: string } | null;
              if (error?.code === "record_changed") {
                tally.conflicts++;
                if (marked && !copy.late && !strange.length)
                  problems.push("refused without a reason");
              } else if (error) {
                // A document may end up without a line.
                if (!isDocument || error.code !== "validation") problems.push(String(error));
              } else {
                if (strange.length) tally.merged++;
                // Whatever nobody else touched is as the code sent it.
                if (marked)
                  for (const row of rows)
                    if (!strange.includes(row)) {
                      const wanted = given.get(row) ?? null;
                      const blank = wanted === JSON.stringify([null, null]);
                      if (at(after, row) !== (blank ? null : wanted))
                        problems.push(`${row} is ${at(after, row)}, not ${wanted}`);
                    }
              }
            }
            reads.push(after);
            if (refused) throw refused;
            return record;
          },
        });
        const ask = ways[way]?.(ctx, () => spy) as Ask;

        const copies: Held[] = [];
        const hold = (answer: Answer, state: number | undefined, late = false) => {
          if (!answer.value || state === undefined) return;
          const rows = (answer.value[list] ?? []) as Row[];
          copies.push({
            rows,
            late,
            since: state,
            from: new Map(rows.map((r) => [r.id ?? "", state])),
          });
        };
        let number = 10;
        const edit = (rows: readonly Row[], own: boolean): Row[] => {
          let next = rows.map((row) => ({ ...row }));
          for (let turn = below(3); turn >= 0; turn--) {
            const place = below(next.length);
            const action = below(10);
            const row = next[place];
            if (action < 5 && row) {
              if (chance(0.3)) row[text] = `t${below(3)}`;
              else row[count] = chance(0.5) ? 1 + below(4) : ++number;
            } else if (action < 7) next.push({ ...extra, [count]: 1 + below(4) });
            else if (action === 7 && next.length > 1) next.splice(place, 1);
            else if (action === 8) next.reverse();
            else if (own && !isDocument) next.push({});
          }
          next = next.map((row, index) =>
            isDocument && chance(0.5) ? { ...row, Sequence_Number: index + 1 } : row,
          );
          return next;
        };
        const write = (copy: Held, repeat = false) => {
          const marked = chance(0.8);
          const rows = repeat ? copy.rows : edit(copy.rows, true);
          // Some code goes on with what it has just sent.
          if (chance(0.4)) copy.rows = rows;
          const values = { [list]: marked ? rows : rows.map(bare) };
          // A list of new rows alone names no reading either.
          const names = marked && rows.some((row) => row.$read !== undefined);
          sent.push({ copy, rows, marked: names, since: states.length - 1 });
          return ask("update", module, id, values);
        };

        hold(await ask("get", module, id), reads.pop());
        for (let step = 0; step < 14; step++) {
          const copy = copies[below(copies.length)] as Held;
          const action = below(12);
          if (action < 4) {
            const rows = edit(await current(), false);
            await others.update(module, id, { [list]: rows } as never).catch(() => {});
            note("peer", await current());
          } else if (action < 6) hold(await ask("get", module, id), reads.pop());
          else if (action === 6) {
            const name = isDocument ? "Subject" : "Phone";
            hold(await ask("update", module, id, { [name]: String(step) }), reads.pop());
          } else if (action === 7) {
            const other = copies[below(copies.length)] as Held;
            const [first, second] = await Promise.all([write(copy), write(other)]);
            const [a, b] = reads.splice(-2);
            hold(first, a);
            hold(second, b);
          } else if (action === 8) {
            const [late, answer] = await Promise.all([ask("get", module, id), write(copy)]);
            // Which of the two came first is not asked: both states are at least that old.
            const pair = reads.splice(-2);
            hold(late, Math.min(...pair), true);
            hold(answer, Math.max(...pair));
          } else hold(await write(copy, action === 9), reads.pop());
          expect([seed, step, ...problems]).toEqual([seed, step]);
          reads.length = 0;
        }
      }
      // The sequences do meet each other.
      expect(tally.conflicts).toBeGreaterThan(20);
      expect(tally.merged).toBeGreaterThan(20);
      expect(tally.writes - tally.conflicts).toBeGreaterThan(100);
    },
    60_000,
  );
});
