import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { addTestFields, fieldBase } from "../customization/test-fields";
import type { AppError, ValidationError } from "../errors";
import { MAX_FIELD_API_NAME } from "../records/address-fields";
import { createFixtureRecordService } from "../records/fixture";
import { loadedStore } from "../records/fixture/open-store";
import type { OrgContext } from "../tenancy/types";
import { FUNCTION_LIMITS, functionLimits } from "./limits";
import { recordGate } from "./records";
import { runCode } from "./sandbox";
import { secretMask } from "./values";

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "functions",
    orgName: "Functions",
    userId: "test-user",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx, { source: "function" });
  const mask = secretMask({});
  const deps: Parameters<typeof recordGate>[0] = {
    person: async () => ctx,
    records: () => records,
    functions: { resolve: async () => null, remember: mask.add },
    describeError: async (_ctx, error: AppError) => ({
      message: error.message,
      fields: (error as ValidationError).fieldErrors,
    }),
  };
  const gate = recordGate(deps);
  const ask = async (...request: unknown[]) => JSON.parse(await gate.call(JSON.stringify(request)));
  const run = (code: string, options = deps) =>
    runCode({
      code,
      names: [],
      values: [],
      context: { user: { id: ctx.userId } },
      timeZone: "UTC",
      call: recordGate(options).call,
      limits: options.limits,
    });
  return { ctx, records, deps, ask, run, mask };
}

afterEach(() => vi.restoreAllMocks());

it("lets code of the browser say what it saw, and nothing else beside the values", async () => {
  const { deps, records } = setup();
  const { functions: _, ...browser } = deps;
  const gate = recordGate(browser);
  const ask = async (...request: unknown[]) => JSON.parse(await gate.call(JSON.stringify(request)));
  const { id } = await records.create("Accounts", { Account_Name: "One", Industry: null });
  const change = (Account_Name: string, options?: object) =>
    ask("update", "Accounts", id, { Account_Name }, ...(options ? [options] : []));
  expect(await change("Two", { seen: { Account_Name: "One" } })).toHaveProperty("value.id", id);
  expect((await change("Three", { seen: { Account_Name: "One" } })).error).toMatchObject({
    code: "record_changed",
  });
  expect((await change("Three", { seen: { Phone: "1" } })).error.code).toBe("validation");
  expect((await change("Three", { trigger: [] })).error.code).toBe("invalid_request");
  expect((await records.get("Accounts", id)).fields.Account_Name).toBe("Two");
  expect(await change("Three")).toHaveProperty("value.Account_Name", "Three");
}, 20_000);

it("takes a field name as long as the system allows", async () => {
  const { ctx, ask } = setup();
  const apiName = "F".repeat(MAX_FIELD_API_NAME);
  await addTestFields(ctx, "Accounts", [
    { ...fieldBase, apiName, label: "Long", dataType: "text", maxLength: 10 },
  ]);
  const made = await ask("create", "Accounts", { Account_Name: "Long", [apiName]: "x" });
  expect(made).toHaveProperty(["value", apiName], "x");
}, 20_000);

it("counts writes against the same limit as reads and ends the run even if caught", async () => {
  const { records, run, deps } = setup();
  const result = await run(
    `
    for (let index = 0; index < 51; index++)
      crm.create("Accounts", { Account_Name: "Example " + index });
    try { crm.search("Accounts", {}) } catch {}
    return "kept going";
  `,
    { ...deps, limits: { ...FUNCTION_LIMITS, calls: 51 } },
  );
  expect(result).toMatchObject({ ok: false, reason: "call_limit" });
  expect(
    await records.count("Accounts", {
      viewId: "all-accounts",
      filters: { field: "Account_Name", comparator: "starts_with", value: "Example " },
    }),
  ).toBe(51);
});

it("uses callee defaults, keeps the same user and log, and masks secrets across calls", async () => {
  const { ctx, run, deps, mask } = setup();
  const calls = vi.fn(async (_person: OrgContext, apiName: string) => ({
    apiName,
    arguments: [
      { name: "apiKey", type: "string" as const, value: "sample-secret" },
      { name: "quantity", type: "number" as const, value: 2 },
    ],
    code: 'await Promise.resolve(); log("inside", apiKey); return { tag: apiKey, quantity, user: context.user.id };',
  }));
  const options = { ...deps, functions: { resolve: calls, remember: mask.add } };
  const result = await run(
    `
    const answer = await crm.call("Example", { quantity: 3 });
    log("outside", answer.tag);
    let wrong;
    try { crm.call("Example", { quantity: "three" }); } catch (error) { wrong = error.code; }
    return { ...answer, wrong };
  `,
    options,
  );
  expect(calls).toHaveBeenCalledWith(ctx, "Example");
  expect(mask.value(result)).toMatchObject({
    ok: true,
    log: ["inside •••", "outside •••"],
    value: { tag: "•••", quantity: 3, user: ctx.userId, wrong: "validation" },
  });
});

it("shares the request budget with a callee", async () => {
  const { run, deps } = setup();
  const options = {
    ...deps,
    limits: { ...FUNCTION_LIMITS, calls: 2 },
    functions: {
      remember: () => {},
      resolve: async () => ({
        apiName: "Search",
        arguments: [],
        code: 'return crm.search("Accounts", { perPage: 10 });',
      }),
    },
  };
  expect(await run('crm.call("Search"); crm.search("Accounts", {});', options)).toMatchObject({
    ok: false,
    reason: "call_limit",
  });
});

it("makes a callee error catchable and identifies its own line when it escapes", async () => {
  const { run, deps } = setup();
  const options = {
    ...deps,
    functions: {
      remember: () => {},
      resolve: async (_person: OrgContext, apiName: string) =>
        apiName === "Broken"
          ? { apiName, arguments: [], code: "\n\nthrow new TypeError('broken');" }
          : null,
    },
  };
  expect(await run('return crm.call("Broken");', options)).toMatchObject({
    ok: false,
    reason: "script_error",
    message: "TypeError: Broken: broken",
    line: 3,
  });
  expect(
    await run(
      `
    const replies = [];
    for (const name of ["Broken", "Missing"]) {
      try { crm.call(name); } catch (error) { replies.push([error.name, error.message]); }
    }
    return replies;
  `,
      options,
    ),
  ).toMatchObject({
    ok: true,
    value: [
      ["TypeError", "broken"],
      ["CrmError", 'Function "Missing" was not found.'],
    ],
  });
});

it("allows ten nested calls and refuses the eleventh with a clear error", async () => {
  const { run, deps } = setup();
  const resolve = vi.fn(async (_person: OrgContext, apiName: string) => ({
    apiName,
    arguments: [{ name: "left", type: "number" as const, value: 0 }],
    code: 'return left === 0 ? "done" : crm.call("Recurse", { left: left - 1 });',
  }));
  const options = { ...deps, functions: { resolve, remember: () => {} } };
  expect(
    await run(
      `
    const value = crm.call("Recurse", { left: 9 });
    try { crm.call("Recurse", { left: 10 }); } catch (error) { return [value, error.message]; }
  `,
      options,
    ),
  ).toMatchObject({
    ok: true,
    value: ["done", "Functions can call one another up to 10 levels deep."],
  });
  expect(resolve).toHaveBeenCalledTimes(20);
});

it("normalizes single-module lookup IDs in creates, updates and subform rows", async () => {
  const { ctx, records, ask } = setup();
  await addTestFields(ctx, "Contacts", [
    {
      ...fieldBase,
      apiName: "Work",
      label: "Work",
      dataType: "subform",
      acceptsJsonArray: true,
      massUpdate: false,
      subform: {
        type: "standard",
        reorder: true,
        maxRows: 5,
        columns: [
          {
            apiName: "Customer",
            label: "Customer",
            dataType: "lookup",
            lookup: { module: "Accounts" },
          },
        ],
      },
    },
  ]);
  const first = await records.create("Accounts", { Account_Name: "First" });
  const next = await records.create("Accounts", { Account_Name: "Next" });
  const created = await ask("create", "Contacts", {
    Last_Name: "Example",
    Account_Name: first.id,
    Work: [{ Customer: { id: next.id } }],
  });
  expect(created.value).toMatchObject({
    Account_Name: { module: "Accounts", id: first.id },
    Work: [{ Customer: { module: "Accounts", id: next.id } }],
  });
  const updated = await ask("update", "Contacts", created.value.id, {
    Account_Name: { id: next.id },
    Work: [{ Customer: first.id }],
  });
  expect(updated.value).toMatchObject({
    Account_Name: { module: "Accounts", id: next.id },
    Work: [{ Customer: { module: "Accounts", id: first.id } }],
  });
  expect(await ask("create", "Tasks", { Subject: "Example", What_Id: first.id })).toMatchObject({
    error: {
      code: "validation",
      fields: { What_Id: [expect.stringContaining("Specify the module")] },
    },
  });
});

it("selects the related lookup automatically when unique and asks for it when ambiguous", async () => {
  const { ctx, records, ask } = setup();
  const parent = await records.create("Accounts", { Account_Name: "Parent" });
  const ref = { id: parent.id, module: "Accounts" };
  const child = await records.create("Contacts", { Last_Name: "Example", Account_Name: ref });
  expect(
    await ask("related", "Accounts", parent.id, "Contacts", { fields: ["Last_Name"] }),
  ).toEqual({ value: { records: [{ id: child.id, Last_Name: "Example" }], more: false } });
  await addTestFields(ctx, "Contacts", [
    {
      ...fieldBase,
      apiName: "Billing_Account",
      label: "Billing Account",
      dataType: "lookup",
      lookup: { module: "Accounts" },
    },
  ]);
  const billed = await records.create("Contacts", { Last_Name: "Billing", Billing_Account: ref });
  expect(await ask("related", "Accounts", parent.id, "Contacts", {})).toMatchObject({
    error: { fields: { field: [expect.stringContaining("Several lookups")] } },
  });
  expect(
    await ask("related", "Accounts", parent.id, "Contacts", {
      field: "Billing_Account",
      fields: ["Last_Name"],
      perPage: 200,
    }),
  ).toEqual({ value: { records: [{ id: billed.id, Last_Name: "Billing" }], more: false } });
  expect(await ask("related", "Accounts", randomUUID(), "Contacts", {})).toMatchObject({
    error: { code: "not_found" },
  });
});

it("searches 377 records 500 times through the engine using the record service scans", async () => {
  const { ctx, records, run, deps } = setup();
  await records.atomically(async () => {
    for (let index = 0; index < 377; index++)
      await records.create("Accounts", { Account_Name: `Load Test ${index}` });
  });
  const rows = loadedStore(ctx.orgId)?.modules.get("Accounts")?.records;
  if (!rows) throw new Error("Fixture records are unavailable.");
  const scans = vi.spyOn(rows, "values");
  const started = performance.now();
  const outcome = await run(
    `
    let count = 0;
    for (let round = 0; round < 500; round++) {
      for (let page = 1; ; page++) {
        const slice = crm.search("Accounts", {
          page, perPage: 200, fields: ["Account_Name"],
          where: [{ field: "Account_Name", comparator: "starts_with", value: "Load Test " }],
        });
        count += slice.records.length;
        if (!slice.more) break;
      }
    }
    return count;
  `,
    {
      ...deps,
      records: () => {
        throw new Error("Searches should use the run's reader.");
      },
      searchRecords: async () => records,
      limits: functionLimits("schedule"),
    },
  );
  const elapsed = performance.now() - started;
  expect(outcome).toMatchObject({ ok: true, value: 377 * 500 });
  expect(scans.mock.calls.length).toBeLessThan(10);
  expect(elapsed).toBeLessThan(12_000);
}, 20_000);
