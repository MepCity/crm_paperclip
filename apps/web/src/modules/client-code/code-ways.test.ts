import { randomUUID } from "node:crypto";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import type { AppError } from "@crm/core/errors";
import { recordGate } from "@crm/core/functions";
import type { OrgContext, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { LastRead } from "@crm/core/records/last-read";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type OpenSandbox, ScriptFrame } from "./frame";
import { widgetReader } from "./widget-frame";
import { WIDGET_SDK } from "./widget-sdk";
import { WORKER_SOURCE } from "./worker-source";

/**
 * The code that runs in a browser, with the interface it really has: from its call to the records
 * and back. How each type of field is compared is tested beside `LastRead`.
 */
type Request = readonly unknown[];
type Server = (request: Request) => Promise<{ value: unknown }>;
type Crm = Record<"get" | "update", (...given: unknown[]) => Promise<Record<string, unknown>>>;
/** Runs `work` as code and gives what it returns, or the code of the error it ends with. */
type Run = (work: string, given: object) => Promise<unknown>;

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

function widget(server: Server): Run {
  let connect: (event: object) => void = () => {};
  const page = {};
  const window = {} as { crm: Crm };
  new Function("addEventListener", "removeEventListener", "parent", "window", WIDGET_SDK)(
    (_type: string, listen: typeof connect) => {
      connect = listen;
    },
    () => {},
    page,
    window,
  );
  const { port1, port2 } = new MessageChannel();
  ends.push(() => port1.close());
  const read = widgetReader();
  const memory = new LastRead();
  port1.onmessage = async ({ data }) => {
    const message = read(data);
    if (message?.type !== "call") throw new Error("The channel would have ended.");
    const answer = message.request.length
      ? await memory.ask(message.request, server)
      : { error: { code: "invalid_request", message: "" } };
    port1.postMessage(JSON.stringify({ id: message.id, ...answer }));
  };
  connect({ source: page, data: "crm-widget", ports: [port2] });
  port1.postMessage(JSON.stringify({ type: "page", page: {} }));
  const state = {};
  return (work, given) =>
    new Function("crm", "state", "given", `return (async () => { ${work} })()`)(
      window.crm,
      state,
      given,
    ).catch((error: { code?: string }) => error.code);
}

function script(server: Server): Run {
  const sandbox: OpenSandbox = (task) => {
    const { port1, port2 } = new MessageChannel();
    const self = { onmessage: null as ((event: object) => void) | null, addEventListener() {} };
    new Function("self", WORKER_SOURCE)(self);
    // The names of the language are the ones of the test here.
    self.onmessage?.({ data: task, ports: [port2] });
    ends.push(() => port1.close());
    return { port: port1, close: () => {} };
  };
  let work = "";
  const texts = { over: "", changes: "", calls: "", questions: "", notHere: "", readOnly: "" };
  const memory: Record<string, ScriptFrame> = {};
  return async (code, given) => {
    work = code;
    // One script for a run of the test: what differs comes with the event.
    memory.frame ??= new ScriptFrame(
      {
        code: `const state = globalThis.testState ??= {};
          const run = new (async () => {}).constructor("crm", "state", "given", event.work);
          let answer;
          try { answer = await run(crm, state, event.given); } catch (error) { answer = error.code; }
          page.stop(JSON.stringify(answer ?? null));`,
        resources: ["globalThis.testState = undefined"],
        texts: { ...texts, failed: "" },
      },
      () => {},
      sandbox,
    );
    const outcome = await memory.frame.fire(
      { can: [], info: {}, fields: {} },
      { work, given },
      {
        changes: () => {},
        call: server as never,
        ask: async () => true,
        log: () => {},
      },
    );
    return outcome.ok ? (JSON.parse(outcome.stop ?? "null") ?? undefined) : outcome.failure.reason;
  };
}

describe.each(Object.entries({ widget, script }))("a %s", (_name, way) => {
  let ctx: OrgContext;
  let others: ReturnType<typeof createFixtureRecordService>;
  let run: Run;
  const asked: Request[] = [];
  beforeEach(() => {
    ctx = { orgId: randomUUID(), orgSlug: "o", orgName: "O", userId: "me", role: "admin" };
    others = createFixtureRecordService({ ...ctx, userId: "peer" });
    asked.length = 0;
    run = way(async (request) => {
      asked.push(request);
      const gate = recordGate({
        person: async () => ctx,
        records: () => createFixtureRecordService(ctx),
        describeError: async (_ctx, error: AppError) => ({ message: error.message }),
      });
      return JSON.parse(await gate.call(JSON.stringify(request)));
    });
  });
  const quote = async (rows: number, more: RecordInput = {}) => {
    const product = await others.create("Products", { Product_Name: "P", Unit_Price: 100 });
    const account = await others.create("Accounts", { Account_Name: "A" });
    const { id } = await others.create("Quotes", {
      Subject: "One",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: Array.from({ length: rows }, () => ({
        ...{ Product_Name: { module: "Products", id: product.id }, List_Price: 100, Quantity: 3 },
        Description: "x".repeat(1_600),
      })),
      ...more,
    } as RecordInput);
    return id;
  };

  it("changes a little of a large record that it names", async () => {
    const id = await quote(150);
    const work = `const record = await crm.get("Quotes", given.id);
      await crm.update("Quotes", given.id, { Subject: "Two" }, record);`;
    expect(await run(work, { id })).toBeUndefined();
    expect((await others.get("Quotes", id)).fields.Subject).toBe("Two");
    expect(asked.at(-1)?.[4]).toEqual({ seen: { Subject: "One" } });
    await others.update("Quotes", id, { Subject: "Theirs" });
    expect(
      await run(`await crm.update("Quotes", given.id, { Subject: "x" }, given.seen)`, {
        ...{ id, seen: { id, Subject: "Two" } },
      }),
    ).toBe("record_changed");
  });

  it("names both halves of a discount, and nothing that it did not read", async () => {
    const id = await quote(1, { Discount: 15 });
    const update = `await crm.update("Quotes", given.id, given.values, given.seen)`;
    const values = { Discount: 5 };
    const seen = { id, Subject: "One", Discount: 15, Discount_Percentage: null };
    expect(await run(update, { id, values, seen })).toBeUndefined();
    expect(asked.at(-1)?.[4]).toEqual({ seen: { Discount: 15, Discount_Percentage: null } });
    await run(update, { id, values: { Subject: "Two" }, seen: { id } });
    expect((await others.get("Quotes", id)).fields.Subject).toBe("Two");
    // What is no record is for the page to refuse.
    for (const wrong of [
      { values: null, seen },
      { values, seen: "x" },
      { values, seen: 5 },
    ])
      expect(await run(update, { id, ...wrong })).toBe("invalid_request");
    expect(await run(update, { id, values: { Subject: "Three" }, seen: null })).toBeUndefined();
  });

  it("writes a list back as it read it, but not over somebody else's", async () => {
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...fieldBase, apiName: "Choices", label: "Choices", dataType: "multiselectpicklist" },
        acceptsJsonArray: true,
        picklist: ["a", "b"].map((name) => ({ displayValue: name, storedValue: name })),
      },
    ]);
    const person = (name: string) => ({
      ...{ type: "email", id: null, name, email: `${name}@example.com` },
    });
    for (const [module, field, a, b, more] of [
      ["Accounts", "Choices", "a", "b", { Account_Name: "One" }],
      [
        ...["Events", "Participants", person("a"), person("b")],
        {
          ...{ Event_Title: "One", Meeting_Venue__s: "Online" },
          ...{ Start_DateTime: "2027-01-04T09:00:00Z", End_DateTime: "2027-01-04T10:00:00Z" },
        },
      ],
    ] as const)
      for (const start of [[a], null]) {
        const make = async () =>
          (await others.create(module, { ...more, [field]: start } as never)).id;
        const read = `state.record = await crm.get(given.module, given.id);`;
        const add = `const { module, id, field, b } = given;
          await crm.update(module, id, { [field]: [...(state.record[field] ?? []), b] });`;
        const id = await make();
        expect(await run(read + add, { module, id, field, b })).toBeUndefined();
        expect((await others.get(module, id)).fields[field]).toHaveLength(start ? 2 : 1);
        const other = await make();
        await run(read, { module, id: other });
        const theirs = start ? [] : [a];
        await others.update(module, other, { [field]: theirs } as never);
        expect(await run(add, { module, id: other, field, b })).toBe("record_changed");
        expect((await others.get(module, other)).fields[field] ?? []).toHaveLength(theirs.length);
      }
  });
});
