import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MODULE_API_NAMES } from "../access/catalogue";
import { addTestFields, fieldBase, type NewField } from "../customization/test-fields";
import type { FieldDataType, RecordInput } from "../records/contract";
import type { RecordFile } from "../records/files";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import { type Ask, bare, context, dice, option, type Records, type Row, ways } from "./code-ways";

/**
 * Every type of field that holds a list or an object, for two rules: what nobody else changed is
 * written, and what somebody else changed does not disappear without a word.
 */
interface Kind {
  type: FieldDataType;
  module: string;
  field: string;
  /** Three items, or three whole values where the field holds no list. */
  items: (records: Records, ctx: OrgContext) => Promise<[unknown, unknown, unknown]>;
  /** What else a record of the module needs. */
  more?: (records: Records) => Promise<RecordInput>;
  /** Other forms in which code may write what it read. */
  forms?: Record<string, (value: never) => unknown>;
  single?: true;
  /** Rows of both are kept. */
  rows?: true;
  /** The server compares it as a set. */
  unordered?: true;
  /** Always holds an item. */
  filled?: true;
}

const list = (apiName: string, dataType: FieldDataType, more: object) =>
  ({
    ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
    ...{ apiName, label: apiName, dataType, ...more },
  }) as NewField;
const file = (id: string, type: string): RecordFile => ({
  ...{ id, name: `${id}.${type.slice(-3)}`, size: 1, type },
});
const files = Object.fromEntries(
  ["a", "b", "c"].flatMap((id) => [
    [`i${id}`, file(`i${id}`, "image/png")],
    [`p${id}`, file(`p${id}`, "application/pdf")],
  ]),
);
const serviceOf = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    listMemberIds: async () => ["me", "peer", "third"],
    uploadedFiles: async (ids) => ids.flatMap((id) => files[id] ?? []),
  });
const three = async <T>(make: (name: string) => T | Promise<T>): Promise<[T, T, T]> => [
  await make("a"),
  await make("b"),
  await make("c"),
];
const person = (name: string) => ({
  ...{ type: "email", id: null, name, email: `${name}@example.com` },
});
const ids = (value: Row[]) => value.map((item) => item.id);
const anew = (value: Row[]) => value.map(bare);
const when = {
  Meeting_Venue__s: "Online",
  Start_DateTime: "2027-01-04T09:00:00Z",
  End_DateTime: "2027-01-04T10:00:00Z",
};

const kinds: Record<string, Kind> = {
  "linked records": {
    ...{ type: "multiselectlookup", module: "Accounts", field: "People", unordered: true },
    items: (records) =>
      three(async (Last_Name) => ({
        ...{ module: "Contacts", id: (await records.create("Contacts", { Last_Name })).id },
      })),
    forms: { anew, ids },
  },
  users: {
    ...{ type: "ownerlookup", module: "Projects", field: "Members" },
    items: async () => ["me", "peer", "third"],
    more: async () => ({ Project_Name: "One" }),
  },
  choices: {
    ...{ type: "multiselectpicklist", module: "Accounts", field: "Choices", unordered: true },
    items: async () => ["a", "b", "c"],
  },
  files: {
    ...{ type: "fileupload", module: "Accounts", field: "Papers", unordered: true },
    items: async () => [{ id: "pa" }, { id: "pb" }, { id: "pc" }],
    forms: { anew, "with ids only": (value: Row[]) => value.map(({ id }) => ({ id })) },
  },
  images: {
    ...{ type: "imageupload", module: "Accounts", field: "Photos", unordered: true },
    items: async () => [{ id: "ia" }, { id: "ib" }, { id: "ic" }],
    forms: { anew },
  },
  rows: {
    ...{ type: "subform", module: "Accounts", field: "Rows", rows: true },
    items: async () => [{ Item: "a" }, { Item: "b" }, { Item: "c" }],
    forms: { anew },
  },
  "product lines": {
    ...{ type: "subform", module: "Quotes", field: "Quoted_Items", rows: true, filled: true },
    items: async (records) => {
      const { id } = await records.create("Products", { Product_Name: "P", Unit_Price: 100 });
      return three((Description) => ({
        ...{ Product_Name: { module: "Products", id }, List_Price: 100, Quantity: 1, Description },
      }));
    },
    more: async (records) => ({
      Subject: "One",
      Account_Name: {
        ...{ module: "Accounts", id: (await records.create("Accounts", { Account_Name: "A" })).id },
      },
    }),
    forms: { anew },
  },
  "price ranges": {
    ...{ type: "subform", module: "Price_Books", field: "Pricing_Details", filled: true },
    items: async () => [
      { From_Range: 1, To_Range: 10, Discount: 0 },
      { From_Range: 11, To_Range: 20, Discount: 5 },
      { From_Range: 21, To_Range: 30, Discount: 9 },
    ],
    more: async () => ({ Price_Book_Name: "Bulk", Active: true, Pricing_Model: "Flat" }),
    forms: { anew },
  },
  "participants by address": {
    ...{ type: "bigint", module: "Events", field: "Participants" },
    items: async () => three(person),
    more: async () => ({ Event_Title: "One", ...when }),
    forms: { anew },
  },
  "participants of every type": {
    ...{ type: "bigint", module: "Events", field: "Participants" },
    items: async (records) => {
      const { id } = await records.create("Contacts", { Last_Name: "b" });
      return [
        { type: "user", id: "peer", name: "a", email: null },
        { type: "contact", id, name: "b", email: null },
        person("c"),
      ];
    },
    more: async () => ({ Event_Title: "One", ...when }),
    forms: { anew },
  },
  reminders: {
    ...{ type: "multireminder", module: "Events", field: "Remind_At" },
    items: async () => [
      { unit: "minutes", period: 5 },
      { unit: "hours", period: 1 },
      { unit: "days", period: 1 },
    ],
    more: async () => ({ Event_Title: "One", ...when }),
    forms: { anew },
  },
  "tasks it waits for": {
    ...{ type: "text", module: "Tasks", field: "Depends_On__s" },
    items: async (records) => {
      const project = await records.create("Projects", { Project_Name: "One" });
      const What_Id = { module: "Projects", id: project.id };
      return three(async (Subject) => (await records.create("Tasks", { Subject, What_Id })).id);
    },
    more: async (records) => {
      const [project] = (
        await records.list("Projects", { viewId: "all-projects", page: 1, perPage: 10 })
      ).records;
      return { Subject: "One", What_Id: { module: "Projects", id: project?.id ?? "" } };
    },
  },
  "a reminder": {
    ...{ type: "ALARM", module: "Tasks", field: "Remind_At", single: true },
    items: () =>
      three((name) => ({
        ALARM: `FREQ=NONE;ACTION=POPUP;TRIGGER=-P${"abc".indexOf(name)}D;TIME=09:00`,
      })),
    more: async () => ({ Subject: "One" }),
  },
  "a repetition": {
    ...{ type: "RRULE", module: "Tasks", field: "Recurring_Activity", single: true },
    items: () => three((n) => ({ RRULE: `FREQ=DAILY;INTERVAL=${"abc".indexOf(n) + 1}` })),
    more: async () => ({ Subject: "One" }),
  },
};

async function setup(kind: Kind) {
  const ctx = context(randomUUID(), "me");
  if (kind.module === "Accounts")
    await addTestFields(ctx, "Accounts", [
      list("People", "multiselectlookup", {
        ...{ lookup: { module: "Contacts" }, relatedLabel: "Accounts" },
      }),
      list("Choices", "multiselectpicklist", { picklist: "abc".split("").map(option) }),
      list("Papers", "fileupload", { upload: { maxFiles: 3 } }),
      list("Photos", "imageupload", { upload: { maxFiles: 3 } }),
      list("Rows", "subform", {
        subform: {
          ...{ type: "standard", maxRows: 50, reorder: true },
          columns: [{ apiName: "Item", label: "Item", dataType: "text" }],
        },
      }),
    ]);
  const others = serviceOf({ ...ctx, userId: "peer" });
  const items = await kind.items(others, ctx);
  const more = (await kind.more?.(others)) ?? { Account_Name: "One" };
  const make = async (value: unknown) =>
    (await others.create(kind.module, { ...more, [kind.field]: value } as RecordInput)).id;
  const stored = async (id: string) =>
    (await others.get(kind.module, id)).fields[kind.field] as unknown;
  /** What somebody else keeps stays the same row. */
  const put = async (id: string, value: unknown) => {
    const held = await stored(id);
    const same = (item: unknown) =>
      (Array.isArray(held) && held.find((one) => nameOf(one) === nameOf(item))) || item;
    const input = { [kind.field]: Array.isArray(value) ? value.map(same) : value };
    await others.update(kind.module, id, input as RecordInput);
  };
  return { ctx, items, make, stored, put };
}
/** What tells an item apart from the others, in every form. */
const nameOf = (item: unknown): unknown => {
  if (typeof item !== "object" || item === null) return item;
  const { id, email, Item, Description, From_Range } = item as Row;
  return Item ?? Description ?? From_Range ?? email ?? id ?? JSON.stringify(bare(item as Row));
};
const names = (value: unknown) =>
  Array.isArray(value) ? value.map(nameOf).sort() : value == null ? [] : [nameOf(value)];

const everyKind = Object.entries(kinds);
const lists = everyKind.flatMap(([name, kind]) =>
  kind.single
    ? []
    : Object.entries({ "as read": (value: unknown) => value, ...kind.forms }).map(
        ([form, shape]) => [name, form, kind, shape as (value: unknown) => unknown[]] as const,
      ),
);

it("covers every type of field that holds a list or an object", async () => {
  const records = serviceOf(context(randomUUID(), "me"));
  const types = new Set(everyKind.map(([, { type }]) => type));
  for (const apiName of MODULE_API_NAMES.map((name) => (name === "Meetings" ? "Events" : name)))
    for (const field of (await records.getModule(apiName)).fields)
      if (field.acceptsJsonArray && !field.readOnly)
        expect([apiName, field.apiName, types.has(field.dataType)]).toEqual([
          ...[apiName, field.apiName, true],
        ]);
});

describe.each(Object.keys(ways))("for a %s", (way) => {
  const open = async (kind: Kind) => {
    const made = await setup(kind);
    const ask = ways[way]?.(made.ctx, () => serviceOf(made.ctx)) as Ask;
    const { module, field } = kind;
    return {
      ...made,
      read: async (id: string) => (await ask("get", module, id)).value?.[field],
      write: async (id: string, value: unknown, ...more: unknown[]) => {
        const { error, value: record } = await ask(
          "update",
          module,
          id,
          { [field]: value },
          ...more,
        );
        return { error: error?.code, value: record?.[field] };
      },
    };
  };

  // Only a function may leave out what a link consists of.
  const own = lists.filter(([, form]) => form !== "ids" || way === "function");

  it.each(own)("%s, %s: writes what nobody else changed", async (_name, _form, kind, shape) => {
    const { items, make, stored, read, write } = await open(kind);
    const [a, b, c] = items;
    for (const start of kind.filled ? [[a]] : [[a], [], null]) {
      const id = await make(start);
      const mine = shape(((await read(id)) ?? []) as unknown[]);
      const first = await write(id, [...mine, b]);
      expect([start, first.error]).toEqual([start, undefined]);
      expect(names(await stored(id))).toEqual(names([...(start ?? []), b]));
      // From the answer, and once more after others came to know of it.
      const second = await write(id, [...shape(first.value as unknown[]), c]);
      expect(second.error).toBeUndefined();
      expect(names(await stored(id))).toEqual(names([...(start ?? []), b, c]));
      if (kind.filled) continue;
      for (const empty of [[], null]) {
        await write(id, [a]);
        expect((await write(id, empty)).error).toBeUndefined();
        expect(names(await stored(id))).toEqual([]);
      }
    }
  });

  it.each(own)("%s, %s: loses no change of others", async (_name, _form, kind, shape) => {
    const { items, make, stored, put, read, write } = await open(kind);
    const [a, b, c] = items;
    const cases = kind.filled
      ? [[[a], [a, b]]]
      : [
          [[a], [a, b]],
          [[a], []],
          [[a], null],
          [[a], [b]],
          [[], [b]],
          [null, [b]],
        ];
    for (const [start, theirs] of cases)
      for (const mine of [(held: unknown[]) => [...held, c], () => [], () => null]) {
        const id = await make(start);
        const held = shape(((await read(id)) ?? []) as unknown[]);
        await put(id, theirs);
        const wanted = mine(held);
        // Nobody can say of an empty list whether it was meant as one of rows.
        if (kind.filled && !wanted?.length) continue;
        const { error } = await write(id, wanted);
        const now = names(await stored(id));
        const place = [start, theirs, wanted];
        if (error) {
          expect([place, error, now]).toEqual([place, "record_changed", names(theirs)]);
          // The code says what it saw, and may go on.
          const again = await read(id);
          const next = [...shape((again ?? []) as unknown[]), c];
          expect((await write(id, next, { seen: { [kind.field]: again } })).error).toBeUndefined();
          expect(names(await stored(id))).toEqual(names([...(theirs ?? []), c]));
        } else if (kind.rows) {
          // Rows are compared one by one: what others added stays, what they deleted is gone.
          const before = names(start);
          const kept = names(theirs).filter(
            (name) => !before.includes(name) || names(wanted).includes(name),
          );
          expect([place, now]).toEqual([
            ...[place, [...kept, ...(wanted?.length ? names([c]) : [])].sort()],
          ]);
        } else {
          // Both came to the same.
          expect([place, names(wanted)]).toEqual([place, names(theirs)]);
        }
      }
  });

  it.each(own)("%s, %s: goes on after it put them in another order", async (...given) => {
    const [, , kind, shape] = given;
    const { items, make, stored, put, read, write } = await open(kind);
    const [a, b, c] = items;
    for (const named of [false, true]) {
      const id = await make([a, b]);
      const old = shape((await read(id)) as unknown[]);
      // As a copy the code made itself.
      const seen = (value: unknown[]) =>
        named
          ? [
              {
                seen: {
                  [kind.field]: value.map((i) => (typeof i === "string" ? i : bare(i as Row))),
                },
              },
            ]
          : [];
      const turned = await write(id, old.toReversed(), ...seen(old));
      expect(turned.error).toBeUndefined();
      const more = await write(id, [...shape(turned.value as unknown[]), c]);
      expect([named, more.error]).toEqual([named, undefined]);
      expect(names(await stored(id))).toEqual(names([a, b, c]));
      // The first copy is still a copy of what only the code itself changed since.
      expect([named, (await write(id, old)).error]).toEqual([named, undefined]);
      expect(names(await stored(id))).toEqual(names([a, b]));
      if (kind.unordered) {
        // The same to the server, whoever did it.
        await put(id, [b, a]);
        await read(id);
        expect((await write(id, [...old, c])).error).toBeUndefined();
      }
    }
  });

  it.each(everyKind.filter(([, { single }]) => single))("%s is one value", async (_name, kind) => {
    const { items, make, stored, put, read, write } = await open(kind);
    const [a, b, c] = items;
    for (const start of [a, null]) {
      const id = await make(start);
      await read(id);
      expect((await write(id, b)).error).toBeUndefined();
      expect(await stored(id)).toEqual(b);
      for (const theirs of [null, a]) {
        const held = await read(id);
        await put(id, theirs);
        expect((await write(id, c)).error).toBe("record_changed");
        // An old copy is an old copy, also after the code was told of the change.
        await read(id);
        expect((await write(id, { ...(held as object), X: "1" })).error).toBe("record_changed");
        expect(await stored(id)).toEqual(theirs);
        await write(id, b, { seen: null });
      }
    }
  });

  /**
   * Two people at one value, in any order. What the code may write over is what its copy held or
   * what it made of that itself since.
   */
  const whole = own.filter(([, , kind]) => !kind.rows && kind.field !== "Pricing_Details");
  it.each(whole)("%s, %s: any order of writes", async (name, _form, kind, shape) => {
    const tally = { refused: 0, written: 0 };
    for (let seed = 1; seed <= 12; seed++) {
      const { below, chance } = dice(seed * 104_729);
      const { items, make, stored, put, read, write } = await open(kind);
      const some = () => items.filter(() => chance(0.5));
      const key = (value: unknown) => ((value ?? []) as unknown[]).map(nameOf).join();
      /** For the server these fields have no order. */
      const kept = (state = "") => (kind.unordered ? state.split(",").sort().join() : state);
      const id = await make(chance(0.3) ? null : some());
      const states = [{ by: "peer", key: key(await stored(id)) }];
      const note = async (by: string) => {
        const now = key(await stored(id));
        // Another order of these is no change, whoever makes it.
        if (kept(now) !== kept(states.at(-1)?.key)) states.push({ by, key: now });
      };
      /** Whether only the code itself changed the value since. */
      const alone = (from: number) => states.slice(from + 1).every(({ by }) => by === "me");
      const copies = [{ value: await read(id), from: 0 }];
      for (let step = 0; step < 16; step++) {
        const action = below(5);
        if (action < 2) {
          await put(id, chance(0.2) ? null : some());
          await note("peer");
        } else if (action === 2) copies.push({ value: await read(id), from: states.length - 1 });
        else {
          const copy = copies[below(copies.length)] as (typeof copies)[number];
          const held = (copy.value ?? []) as unknown[];
          const more = items.filter((item) => !names(held).includes(nameOf(item)));
          const stay = shape(held).filter(() => chance(0.7));
          const wanted = [...stay, ...more.filter(() => chance(0.5))];
          const before = states.at(-1)?.key;
          const answer = await write(id, wanted.length || chance(0.5) ? wanted : null);
          await note("me");
          const after = states.at(-1)?.key;
          const place = [name, seed, step];
          if (answer.error) {
            tally.refused++;
            expect([...place, answer.error, after]).toEqual([...place, "record_changed", before]);
            // While nobody else changed anything there is nothing to refuse.
            expect([...place, alone(0)]).toEqual([...place, false]);
            // A copy with its marks is known to be a new one.
            if ((wanted as Row[]).some((item) => item?.$read))
              expect([...place, alone(copy.from)]).toEqual([...place, false]);
          } else {
            tally.written++;
            expect([...place, kept(after)]).toEqual([...place, kept(key(wanted))]);
            // What this wrote over was known to the code.
            if (kept(after) !== kept(before) && !alone(copy.from))
              expect([...place, kept(before)]).toEqual([...place, kept(states[copy.from]?.key)]);
            copies.push({ value: answer.value, from: states.length - 1 });
          }
        }
      }
    }
    expect(tally.refused).toBeGreaterThan(5);
    expect(tally.written).toBeGreaterThan(20);
  });
});

it("does not take a list copied from another record for a reading of this one", async () => {
  const kind = kinds["linked records"] as Kind;
  const { ctx, items, make, stored } = await setup(kind);
  const ask = ways.widget?.(ctx, () => serviceOf(ctx)) as Ask;
  const [from, to] = [await make(items.slice(0, 2)), await make([items[2]])];
  const copy = (await ask("get", "Accounts", from)).value?.People;
  await ask("get", "Accounts", to);
  expect((await ask("update", "Accounts", to, { People: copy })).error).toBeUndefined();
  expect(names(await stored(to))).toEqual(names(items.slice(0, 2)));
});

it("counts another order as a change where the order is part of the value", async () => {
  const kind = kinds["participants by address"] as Kind;
  const { ctx, items, make, put } = await setup(kind);
  const ask = ways.widget?.(ctx, () => serviceOf(ctx)) as Ask;
  const id = await make(items.slice(0, 2));
  const read = async () => (await ask("get", "Events", id)).value?.Participants as Row[];
  const add = async (held: Row[]) =>
    (await ask("update", "Events", id, { Participants: [...held, items[2]] })).error?.code;
  const old = await read();
  await put(id, items.slice(0, 2).toReversed());
  const now = await read();
  expect([await add(old), await add(now)]).toEqual(["record_changed", undefined]);
});
