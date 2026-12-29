import { getDb, type OrgContext, removeMember, setOrganizationTimeZone, withOrg } from "@crm/core";
import { readApiUsage } from "@crm/core/api-usage";
import { MAX_CHAIN, type RuleAction, type WorkflowRuleInput } from "@crm/core/automation";
import type { AppError, ValidationError } from "@crm/core/errors";
import {
  createFunctionHandlers,
  type FunctionCategory,
  FunctionSchedules,
  Functions,
  type FunctionsOptions,
} from "@crm/core/functions";
import { HandlerRegistry, PostgresJobQueue, Worker } from "@crm/core/jobs";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  runDueJobs,
} from "@crm/core/testing";
import { sql } from "@crm/db";
import { describe, expect, it, vi } from "vitest";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getFunctionSchedules, getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { jobCatalog, jobQueue } from "./queue";
import { jobHandlers } from "./runtime";

type Argument = {
  name: string;
  type: "string" | "number" | "boolean" | "map" | "list" | "record";
  value: unknown;
};

/** The application's own wiring: records, access, rules and the job queue. */
async function setup() {
  const { ctx } = await createTestOrganization();
  const functions = getFunctions();
  let count = 0;
  const write = async (
    code: string,
    {
      category = "standalone",
      args = [],
      by = ctx,
    }: Partial<{
      category: FunctionCategory;
      args: Argument[];
      by: OrgContext;
    }> = {},
  ) => {
    count++;
    const made = await functions.create(by, {
      name: `Function ${count}`,
      apiName: `function_${count}`,
      description: "",
      category,
    });
    return functions.save(by, made.id, { code, arguments: args }, made.revision);
  };
  const test = (code: string, args: Argument[] = [], given = {}, by = ctx) =>
    write(code, { args, by }).then((fn) => functions.test(by, fn.id, fn, given));
  const records = getRecordService(ctx);
  const lead = (fields: Record<string, string | number> = {}) =>
    records.create("Leads", {
      Last_Name: "Yılmaz",
      Company: "Mep",
      Owner: ctx.userId,
      ...fields,
    });
  const work = async (at = Date.now(), handlers = jobHandlers()) => {
    const result = await runDueJobs({
      queue: new PostgresJobQueue(
        jobCatalog,
        () => at,
        () => 1,
      ),
      catalog: jobCatalog,
      handlers,
      organizationId: ctx.orgId,
    });
    await getAutomation().idle();
    return result;
  };
  const rule = (actions: RuleAction[], more: Partial<WorkflowRuleInput> = {}, by = ctx) =>
    getAutomationRules().saveWorkflow(by, {
      module: "Leads",
      name: `Rule ${++count}`,
      description: "",
      active: true,
      trigger: { kind: "record", on: "create", repeat: true },
      branches: [{ criteria: null, actions, scheduled: [] }],
      ...more,
    });
  return { ctx, functions, write, test, records, lead, work, rule };
}
const problems = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: ValidationError) => error.fieldErrors ?? (error as AppError).code,
  );

describe("functions", () => {
  it("keeps versions, refuses unreadable code and restores an earlier one", async () => {
    const { ctx, functions, write } = await setup();
    const fn = await write("return 1");
    expect(fn.version).toBe(2);
    await expect(
      functions.save(ctx, fn.id, { code: "return 1;\nreturn (", arguments: [] }, fn.revision),
    ).rejects.toMatchObject({ messageKey: "functionSyntax", messageValues: { line: 2 } });
    // Nothing changed, no version.
    expect(
      (await functions.save(ctx, fn.id, { code: "return 1", arguments: [] }, fn.revision)).version,
    ).toBe(2);
    const next = await functions.save(ctx, fn.id, { code: "return 2", arguments: [] }, fn.revision);
    await expect(
      functions.save(ctx, fn.id, { code: "return 3", arguments: [] }, fn.revision),
    ).rejects.toMatchObject({ code: "conflict" });
    const back = await functions.restore(ctx, fn.id, 2, next.revision);
    expect(back).toMatchObject({ code: "return 1", version: 4 });
    expect((await functions.versions(ctx, fn.id)).map((v) => [v.version, v.restoredFrom])).toEqual([
      [4, 2],
      [3, null],
      [2, null],
      [1, null],
    ]);
  });

  it("refuses names, arguments and codes that cannot be used", async () => {
    const { ctx, functions, write } = await setup();
    const fn = await write("return 1");
    const base = { name: "A", apiName: "a", description: "", category: "button" };
    expect(await problems(functions.create(ctx, { ...base, name: " ", apiName: "1a" }))).toEqual({
      name: ["required"],
      apiName: ["invalid"],
    });
    expect(await problems(functions.create(ctx, { ...base, apiName: "FUNCTION_1" }))).toEqual({
      apiName: ["taken"],
    });
    const save = (args: Argument[], code = "") =>
      problems(functions.save(ctx, fn.id, { code, arguments: args }, fn.revision));
    const arg = (name: string, value: unknown = null) => ({ name, type: "number" as const, value });
    expect(await save([arg("await")])).toEqual({ "arguments.0.name": ["reserved"] });
    expect(await save([arg("a, b = crm")])).toEqual({ "arguments.0.name": ["invalid"] });
    expect(await save([arg("a"), arg("a")])).toEqual({ arguments: ["duplicate"] });
    expect(await save([arg("a", "x")])).toEqual({ "arguments.0.value": ["type"] });
    expect(await save([], "x".repeat(110_000))).toEqual({ code: ["too_long"] });
  });

  it("is for administrators of the same organization only", async () => {
    const { ctx, functions, write } = await setup();
    const fn = await write("return 1");
    const { ctx: member } = await addTestMember(ctx, "member");
    const { ctx: stranger } = await createTestOrganization();
    for (const work of [
      (at: OrgContext) =>
        functions.list(at).then((list) => list.length || Promise.reject({ code: "none" })),
      (at: OrgContext) => functions.get(at, fn.id),
      (at: OrgContext) => functions.save(at, fn.id, fn, fn.revision),
      (at: OrgContext) => functions.test(at, fn.id, fn, {}),
      (at: OrgContext) => functions.versions(at, fn.id),
      (at: OrgContext) => functions.remove(at, fn.id),
    ]) {
      expect(await problems(work(member))).toBe("forbidden");
      expect(["not_found", "none"]).toContain(await problems(work(stranger)));
    }
    expect(await problems(functions.runs(member))).toBe("forbidden");
    expect(await functions.runs(stranger, { functionId: fn.id })).toEqual([]);
  });
});

describe("a test run", () => {
  it("reads and writes records as the editor and leaves a run in the history", async () => {
    const { ctx, functions, test, records, lead } = await setup();
    const { id } = await lead({ City: "Ankara" });
    await lead({ Last_Name: "Demir", City: "Bursa" });
    const run = await test(
      `const lead = crm.get("Leads", record.id);
       const found = crm.search("Leads", { where: [{ field: "City", comparator: "equal", value: "Bursa" }], fields: ["Last_Name"] });
       crm.update("Leads", lead.id, { City: city });
       const made = crm.create("Leads", { Last_Name: "Yeni", Company: "Mep" });
       log("done", context.user.name.length > 0, context.source);
       return { was: lead.City, found: found.records.map((r) => r.Last_Name), more: found.more, made: made.id, owner: made.Owner };`,
      [
        { name: "record", type: "record", value: null },
        { name: "city", type: "string", value: "İzmir" },
      ],
      { record: { module: "Leads", id } },
    );
    expect(run).toMatchObject({
      status: "done",
      source: "test",
      userId: ctx.userId,
      log: ["done true test"],
      calls: 4,
      writes: 2,
      result: { was: "Ankara", found: ["Demir"], more: false, owner: ctx.userId },
    });
    expect((await records.get("Leads", id)).fields.City).toBe("İzmir");
    const made = (run.result as { made: string }).made;
    expect((await records.get("Leads", made)).fields.Created_By).toBe(ctx.userId);
    expect(await functions.runs(ctx)).toMatchObject([{ id: run.id, version: 2 }]);
    const { rows } = await readApiUsage(ctx, 24);
    expect(
      rows.filter(({ applicationId }) => applicationId === `function:${run.functionId}`),
    ).toMatchObject(
      ["create", "get", "search", "update"].map((operation) => ({
        applicationName: "Function 1",
        route: `/crm/internal/functions/${operation}`,
        module: "Leads",
        done: 1,
        failed: 0,
      })),
    );
  });

  it("gets the same refusals as a form, and may go on after them", async () => {
    const { test, lead } = await setup();
    const { id } = await lead();
    const run = await test(
      `const tried = (work) => { try { work(); return "allowed" } catch (e) { return [e.code, Object.keys(e.fields ?? {})] } };
       return [
         tried(() => crm.create("Leads", { Company: "x" })),
         tried(() => crm.update("Leads", "${id}", { Email: "no mail" })),
         tried(() => crm.update("Leads", "${id}", { Created_Time: "2020-01-01T00:00:00Z" })),
         tried(() => crm.update("Leads", "${id}", { Nothing: 1 })),
         tried(() => crm.get("Leads", "999999")),
         tried(() => crm.get("Users", "1")),
         tried(() => crm.search("Leads", { where: [{ field: "Nothing", comparator: "equal", value: 1 }] })),
         tried(() => crm.search("Leads", { perPage: 5000 })),
         tried(() => crm.get("Leads")),
         tried(() => crm.create("Leads", JSON.parse('{"__proto__": {"a": 1}, "Last_Name": "x"}'))),
         tried(() => { let deep = []; for (let i = 0; i < 500; i++) deep = [deep]; crm.create("Leads", { Last_Name: deep }) }),
       ].map(([code]) => code)`,
    );
    expect(run.status).toBe("done");
    expect(run.result).toEqual([
      "validation",
      "validation",
      expect.stringMatching(/validation|forbidden/),
      "validation",
      "not_found",
      expect.stringMatching(/not_found|forbidden/),
      "validation",
      "invalid_request",
      "invalid_request",
      "invalid_request",
      "invalid_request",
    ]);
  });

  it("accepts more than 100 requests and more than 50 writes in an editor run", async () => {
    const { test, records } = await setup();
    const run = await test(`
      for (let i = 0; i < 60; i++) {
        crm.create("Leads", { Last_Name: "Many", Company: "x" });
        crm.search("Leads", { perPage: 10 });
      }
    `);
    expect(run).toMatchObject({ status: "done", calls: 120, writes: 60 });
    const { total } = (await records.search({ text: "Many", modules: ["Leads"] }))[0] ?? {};
    expect(total).toBe(60);
  }, 60_000);

  it("keeps secrets out of the history", async () => {
    const { test } = await setup();
    const run = await test(
      `log("calling with", apiKey, { apiKey, id }); if (options.password) throw new Error("bad " + apiKey + options.password);`,
      [
        { name: "apiKey", type: "string", value: "sk-very-secret" },
        { name: "id", type: "string", value: "42" },
        { name: "options", type: "map", value: { password: "hunter22", mode: "x" } },
      ],
    );
    expect(run).toMatchObject({
      status: "failed",
      arguments: { apiKey: "•••", id: "42", options: { password: "•••", mode: "x" } },
      message: "bad ••••••",
    });
    expect(JSON.stringify(run)).not.toMatch(/very-secret|hunter/);
  });

  it("keeps secrets out of the history that are cut, very long or written as JSON", async () => {
    const { test } = await setup();
    const args = [
      { name: "password", type: "string", value: "Battery\u0001staple" },
      { name: "token", type: "string", value: "Zq8".repeat(13_334) },
    ] as const;
    const cut = await test(`throw new Error("x".repeat(1993) + password);`, [...args]);
    expect(cut).toMatchObject({ status: "failed", message: `${"x".repeat(1993)}…` });
    const run = await test(`log({ password }, token); return "done " + token;`, [...args]);
    expect(run).toMatchObject({ status: "done", result: "done •••" });
    expect(JSON.stringify([cut, run])).not.toMatch(/Batt|staple|Zq8/);
  });

  it.each([
    ["number", 123456],
    ["string", "xyz"],
  ] as const)("keeps a secret %s out of what a run returns and stores", async (type, value) => {
    const { test } = await setup();
    const run = await test(
      `log(password, "pin " + password); return { password, tag: [password] };`,
      [{ name: "password", type, value }],
    );
    expect(run).toMatchObject({
      status: "done",
      arguments: { password: "•••" },
      result: { password: "•••", tag: ["•••"] },
    });
    expect(JSON.stringify(run)).not.toContain(String(value));
  });

  it("calls the latest saved function in its own organization and allows deleting the callee", async () => {
    const { ctx, functions, write } = await setup();
    const other = await setup();
    const callee = await write("return quantity", {
      category: "schedule",
      args: [{ name: "quantity", type: "number", value: 2 }],
    });
    await other.write('return "different organization"', { category: "automation" });
    const caller = await write(`return crm.call("${callee.apiName.toUpperCase()}");`);
    expect(await functions.test(ctx, caller.id, caller, {})).toMatchObject({ result: 2, calls: 1 });
    await functions.save(
      ctx,
      callee.id,
      {
        code: "return quantity * 3",
        arguments: callee.arguments,
      },
      callee.revision,
    );
    expect(await functions.test(ctx, caller.id, caller, {})).toMatchObject({ result: 6, calls: 1 });
    expect(await functions.runs(ctx, { functionId: callee.id })).toEqual([]);
    await functions.remove(ctx, callee.id);
    expect(await functions.test(ctx, caller.id, caller, {})).toMatchObject({
      status: "failed",
      reason: "script_error",
      line: 1,
    });
  });

  it("stores characters and depths that the database would refuse", async () => {
    const { test } = await setup();
    expect(await test(String.raw`log("a\0b\ud800"); return "a\0b\ud800c"`)).toMatchObject({
      status: "done",
      log: ["ab"],
      result: "abc",
    });
    expect(
      await test("let deep = 1; for (let i = 0; i < 200; i++) deep = [deep]; return deep"),
    ).toMatchObject({ status: "failed", reason: "output_limit" });
  });

  it("lets only a few run at once and frees the places again", async () => {
    const { ctx, functions, write } = await setup();
    const fn = await write("for (let i = 0; i < 2e6; i++);");
    const start = () => problems(functions.test(ctx, fn.id, fn, {}));
    const results = await Promise.all([start(), start(), start(), start()]);
    expect(results.sort()).toEqual(["allowed", "allowed", "conflict", "conflict"]);
    expect(await start()).toBe("allowed");
  });
});

describe("a button", () => {
  it("has the rights of the person who presses it", async () => {
    const { ctx, functions, write, lead } = await setup();
    // Without a record of their own to see: Leads are private below the same role.
    const { ctx: member } = await addAccessTestMember(ctx);
    const foreign = await lead();
    const fn = await write(
      `const see = (id) => { try { return crm.get("Leads", id).id === id } catch (e) { return e.code } };
       const own = crm.create("Leads", { Last_Name: "Own", Company: "x" });
       log("only administrators read this");
       return [see(record.id), see(own.id), own.Owner, context.record.id];`,
      { category: "button", args: [{ name: "record", type: "record", value: null }] },
    );
    const record = { module: "Leads", id: foreign.id };
    const expected = await getRecordService(member)
      .get("Leads", foreign.id)
      .then(
        () => true,
        (error: AppError) => error.code,
      );
    const result = await functions.runForButton(member, {
      functionId: fn.id,
      record,
      values: { record },
    });
    expect(result).toEqual({
      runId: expect.any(String),
      ok: true,
      reason: null,
      refusal: null,
      result: [expected, true, member.userId, foreign.id],
    });
    expect(await problems(functions.getRun(member, result.runId))).toBe("forbidden");
    expect(await functions.getRun(ctx, result.runId)).toMatchObject({
      source: "button",
      userId: member.userId,
    });
    const other = await write("return 1", { category: "schedule" });
    expect(await problems(functions.runForButton(member, { functionId: other.id }))).toEqual({
      functionId: ["category"],
    });
  });
});

const call = (
  functionId: string,
  args: Extract<RuleAction, { kind: "function" }>["arguments"] = [],
) => ({ kind: "function", functionId, arguments: args }) as RuleAction;

describe("a workflow rule", () => {
  it("runs a function after the change, for the administrator who chose it", async () => {
    const { ctx, functions, write, rule, records, lead, work } = await setup();
    const fn = await write(
      `crm.update(record.module, record.id, { Description: city + "/" + size + "/" + mode + "/" + context.source });`,
      {
        category: "automation",
        args: [
          { name: "record", type: "record", value: null },
          { name: "city", type: "string", value: "none" },
          { name: "size", type: "number", value: 7 },
          { name: "mode", type: "string", value: "default" },
        ],
      },
    );
    const saved = await rule([
      call(fn.id, [
        { name: "record", from: { kind: "record" } },
        { name: "city", from: { kind: "field", field: "City" } },
        { name: "size", from: { kind: "value", value: 3 } },
      ]),
    ]);
    const { ctx: member } = await addTestMember(ctx, "member");
    const made = await getRecordService(member).create("Leads", {
      Last_Name: "Kaya",
      Company: "Mep",
      City: "Van",
    });
    expect((await getAutomationRules().runs(ctx, saved.id))[0]?.actions).toMatchObject([
      { state: "started", reason: "function_waiting", detail: fn.name },
    ]);
    expect((await work()).failures).toEqual([]);
    expect((await records.get("Leads", made.id)).fields.Description).toBe(
      "Van/3/default/automation",
    );
    const [ran] = await functions.runs(ctx, { functionId: fn.id });
    expect(ran).toMatchObject({ status: "done", source: "automation", userId: ctx.userId });
    expect((await getAutomationRules().runs(ctx, saved.id))[0]).toMatchObject({
      status: "done",
      actions: [{ state: "done", functionRunId: ran?.id }],
    });
    await lead();
  });

  it("is the only thing whose actions start a function, whoever they name", async () => {
    const { ctx, functions, write, records, lead, work } = await setup();
    const fn = await write("return 1", { category: "automation" });
    const { id } = await lead();
    await getAutomation().followWizard(ctx, {
      key: "forged",
      wizard: { id: crypto.randomUUID(), name: "Forged", module: "Leads" },
      record: await records.get("Leads", id),
      actions: [{ ...call(fn.id), runAs: ctx.userId } as RuleAction],
    });
    await work();
    expect(await functions.runs(ctx, { functionId: fn.id })).toEqual([]);
  });

  it("shows a failed function on the run of the rule", async () => {
    const { ctx, write, rule, lead, work } = await setup();
    const fn = await write("throw new Error('no')", { category: "automation" });
    const saved = await rule([call(fn.id)]);
    await lead();
    await work();
    expect((await getAutomationRules().runs(ctx, saved.id))[0]).toMatchObject({
      status: "failed",
      actions: [{ state: "failed", reason: "function_failed" }],
    });
  });

  it("is started again once from the failures, with the rights of who asks", async () => {
    const { ctx, functions, write, rule, lead, work, test } = await setup();
    const fn = await write("throw new Error('no')", { category: "automation" });
    await rule([call(fn.id)]);
    await lead();
    await work();
    const [first] = await functions.runs(ctx, { failed: true });
    const id = first?.id ?? "";
    const { ctx: admin } = await addTestMember(ctx, "admin");
    const { ctx: plain } = await addTestMember(ctx, "member");
    await expect(functions.runAgain(plain, [id])).rejects.toThrow();
    // Two people at once: one of them starts it.
    const both = await Promise.all([
      functions.runAgain(admin, [id]),
      functions.runAgain(admin, [id, id]),
    ]);
    expect(both.map(({ started }) => started.length).sort()).toEqual([0, 1]);
    await functions.save(ctx, fn.id, { code: "return 1", arguments: [] }, fn.revision);
    await work();
    const runs = await functions.runs(ctx, { functionId: fn.id });
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({
      status: "done",
      source: "automation",
      userId: admin.userId,
      record: first?.record,
      retried: false,
    });
    expect(runs[1]).toMatchObject({ id, status: "failed", retried: true });
    // What succeeded, what is not known and what had secrets is left alone.
    const secret = await test("throw new Error('no')", [
      { name: "apiKey", type: "string", value: "sk-very-secret" },
    ]);
    expect(
      await functions.runAgain(ctx, [runs[0]?.id ?? "", crypto.randomUUID(), "x", secret.id]),
    ).toEqual({ started: [], secret: 1, repeated: 2 });
  });

  it("does not go round: function, rule and function again", async () => {
    const { ctx, functions, write, rule, records, lead, work } = await setup();
    const args: Argument[] = [{ name: "record", type: "record", value: null }];
    const code = (field: string) =>
      `const now = crm.get("Leads", record.id); crm.update("Leads", record.id, { ${field}: String(Number(now.${field} ?? 0) + 1) });`;
    const a = await write(code("City"), { category: "automation", args });
    const b = await write(code("State"), { category: "automation", args });
    const every = { trigger: { kind: "record", on: "create_or_edit", repeat: true } } as const;
    const given = [{ name: "record", from: { kind: "record" } } as const];
    // Four rules that all answer every edit with a function.
    for (const fn of [a, b, a, b]) await rule([call(fn.id, given)], every);
    const { id } = await lead();
    for (let round = 0; round < 12; round++) await work(Date.now() + round * 60_000);
    expect(await work(Date.now() + 3_600_000)).toEqual({ done: 0, failures: [] });
    const runs = await functions.runs(ctx, {}, 200);
    expect(runs.every(({ status }) => status === "done")).toBe(true);
    expect(runs.length).toBeLessThanOrEqual(4 * MAX_CHAIN);
    const { City, State } = (await records.get("Leads", id)).fields;
    expect(Number(City) + Number(State)).toBe(runs.length);
  }, 60_000);

  it("starts no rule after a write that asked for none", async () => {
    const { functions, write, test, rule, ctx, work } = await setup();
    const args: Argument[] = [{ name: "record", type: "record", value: null }];
    const fn = await write("return record.id", { category: "automation", args });
    await rule([call(fn.id, [{ name: "record", from: { kind: "record" } }])], {
      trigger: { kind: "record", on: "create_or_edit", repeat: true },
    });
    const run = await test(
      `const quiet = crm.create("Leads", { Last_Name: "Quiet", Company: "x" }, { trigger: [] }).id;
       crm.update("Leads", quiet, { City: "Bursa" }, { trigger: [] });
       const loud = crm.create("Leads", { Last_Name: "Loud", Company: "x" }, { trigger: ["workflow"] }).id;
       crm.update("Leads", loud, { City: "Bursa" });
       try { crm.create("Leads", { Last_Name: "x", Company: "x" }, { trigger: ["other"] }) } catch (e) { return [e.code, loud] }`,
    );
    expect(run).toMatchObject({ status: "done", result: ["invalid_request", expect.any(String)] });
    for (let round = 0; round < 3; round++) await work(Date.now() + round * 60_000);
    const loud = (run.result as string[])[1];
    expect(
      (await functions.runs(ctx, { functionId: fn.id })).map(({ record }) => record?.id),
    ).toEqual([loud, loud]);
  });

  it("lets only administrators choose a function, and others keep it as it is", async () => {
    const { ctx, write, rule } = await setup();
    const fn = await write("return 1", { category: "automation" });
    const wrong = await write("return 1", { category: "button" });
    expect(await problems(rule([call(wrong.id)]))).toEqual({ "branches.0.actions": ["function"] });
    expect(await problems(rule([call(fn.id, [{ name: "x", from: { kind: "record" } }])]))).toEqual({
      "branches.0.actions": ["function_arguments"],
    });
    const { ctx: second } = await addTestMember(ctx, "admin");
    // A request cannot name whose rights it wants.
    const saved = await rule([{ ...call(fn.id), runAs: second.userId } as RuleAction]);
    expect(saved.branches[0]?.actions[0]).toMatchObject({ runAs: ctx.userId });
    const again = await getAutomationRules().saveWorkflow(
      second,
      { ...saved, name: "Other name" },
      saved,
    );
    expect(again.branches[0]?.actions[0]).toMatchObject({ runAs: ctx.userId });
    expect(await problems(getFunctions().remove(ctx, fn.id))).toBe("conflict");
    expect(await getFunctions().uses(ctx, fn.id)).toMatchObject([
      { kind: "workflow", name: "Other name" },
    ]);
    await getAutomationRules().remove(ctx, "workflow", saved.id);
    expect(await problems(getFunctions().remove(ctx, fn.id))).toBe("allowed");
  });

  it("does nothing any more for somebody who lost the right", async () => {
    const { ctx, functions, write, rule, lead, work } = await setup();
    const { ctx: second } = await addTestMember(ctx, "admin");
    const fn = await write("crm.create('Leads', { Last_Name: 'x', Company: 'x' })", {
      category: "automation",
    });
    await rule([call(fn.id)], {}, second);
    await removeMember(ctx, { userId: second.userId });
    await lead();
    await work();
    expect(await functions.runs(ctx, { functionId: fn.id })).toMatchObject([
      { status: "failed", reason: "no_access" },
    ]);
    expect((await functions.getRun(ctx, (await functions.runs(ctx))[0]?.id ?? "")).writes).toBe(0);
  });
});

describe("a schedule", () => {
  const START = Date.parse("2027-01-04T08:00:00Z");
  const DAY = 86_400_000;
  async function planned(more: object = {}, code = "return context.source") {
    const all = await setup();
    let now = START;
    const parts = () => {
      const clock = () => new Date(now);
      const queue = new PostgresJobQueue(
        jobCatalog,
        () => now,
        () => 1,
      );
      const functions = new Functions({
        records: (at) => getRecordService(at),
        jobQueue: queue,
        now: clock,
      });
      return {
        functions,
        schedules: new FunctionSchedules({ functions, jobQueue: queue, now: clock }),
      };
    };
    const first = parts();
    const fn = await all.write(code, { category: "schedule" });
    const input = {
      name: "Daily",
      description: "",
      functionId: fn.id,
      startDate: "2027-01-05",
      startTime: "09:00",
      repeat: { kind: "daily" },
      end: { kind: "never" },
      active: true,
      ...more,
    };
    return {
      ...all,
      ...first,
      fn,
      input,
      schedule: await first.schedules.save(all.ctx, input),
      restarted: parts,
      /** The worker's round at a moment, with a restarted server's parts if given. */
      at: (iso: string, { functions, schedules } = first) => {
        now = Date.parse(iso);
        return all.work(now, createFunctionHandlers(functions, schedules));
      },
      runs: () => first.functions.runs(all.ctx, { scheduled: true }),
    };
  }

  it("runs at its time, for its owner, and shows the last and the next run", async () => {
    const { ctx, schedule, schedules, at, runs } = await planned();
    // The organization of the tests counts in Istanbul time.
    expect(schedule).toMatchObject({ nextRunAt: "2027-01-05T06:00:00.000Z", ownerId: ctx.userId });
    await at("2027-01-05T05:59:00Z");
    expect(await runs()).toEqual([]);
    await at("2027-01-05T06:00:10Z");
    expect(await runs()).toMatchObject([
      { status: "done", source: "schedule", userId: ctx.userId },
    ]);
    expect(await schedules.get(ctx, schedule.id)).toMatchObject({
      nextRunAt: "2027-01-06T06:00:00.000Z",
      lastRun: { status: "done" },
    });
  });

  it("runs once for a time with two workers and with a repeated delivery", async () => {
    const { ctx, functions, schedules, schedule, restarted, runs } = await planned();
    const due = new Date("2027-01-05T06:00:00Z");
    const other = restarted();
    await Promise.all([
      schedules.runDue(ctx.orgId, schedule.id, due),
      other.schedules.runDue(ctx.orgId, schedule.id, due),
      schedules.runDue(ctx.orgId, schedule.id, due),
    ]);
    const [run, ...more] = await runs();
    expect(more).toEqual([]);
    expect((await schedules.get(ctx, schedule.id)).nextRunAt).toBe("2027-01-06T06:00:00.000Z");
    const id = run?.id ?? "";
    await Promise.all([
      functions.runQueued(ctx.orgId, id),
      other.functions.runQueued(ctx.orgId, id),
    ]);
    await functions.runQueued(ctx.orgId, id);
    expect(await runs()).toMatchObject([{ status: "done" }]);
  });

  it("renews a schedule's lease and executes workflow functions while that schedule is running", async () => {
    const { ctx, write } = await setup();
    const other = await setup();
    const scheduled = await write(
      'return crm.create("Accounts", { Account_Name: "Scheduled write" }).id;',
      { category: "schedule" },
    );
    const localRule = await write('return "local workflow";', { category: "automation" });
    const remoteRule = await other.write('return "other workflow";', { category: "automation" });
    let now = START;
    const queue = new PostgresJobQueue(jobCatalog, () => now);
    const starts = vi.fn();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const functions = new Functions({
      jobQueue: queue,
      now: () => new Date(now),
      records: (person) => {
        const records = getRecordService(person);
        return {
          ...records,
          async create(...args) {
            starts();
            await held;
            return records.create(...args);
          },
        };
      },
    });
    const schedules = new FunctionSchedules({
      functions,
      jobQueue: queue,
      now: () => new Date(now),
    });
    const schedule = await schedules.save(ctx, {
      name: "Daily",
      description: "",
      functionId: scheduled.id,
      startDate: "2027-01-05",
      startTime: "09:00",
      repeat: { kind: "daily" },
      end: { kind: "never" },
      active: true,
    });
    now = Date.parse("2027-01-05T06:00:00Z");
    const handlers = createFunctionHandlers(functions, schedules);
    const renewMs = 30;
    const worker = new Worker({
      queue,
      catalog: jobCatalog,
      handlers: new HandlerRegistry(
        jobHandlers().map(
          (handler) => handlers.find(({ kind }) => kind === handler.kind) ?? handler,
        ),
      ),
      workerId: "function-lease-test",
      concurrency: 4,
      pollMs: 10,
      leaseMs: 3 * renewMs,
      renewMs,
    });
    const renew = vi.spyOn(queue, "renew");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    worker.start();
    try {
      await vi.waitFor(() => expect(starts).toHaveBeenCalledTimes(1));
      const [run] = await functions.runs(ctx, { scheduleId: schedule.id });
      if (!run) throw new Error("Schedule run did not start.");
      const findJob = () =>
        withOrg(
          ctx,
          async (tx) =>
            (
              await tx.execute(sql`SELECT id, status, attempts, lease_expires_at
          FROM jobs WHERE organization_id = ${ctx.orgId} AND payload->>'runId' = ${run.id}`)
            ).rows[0],
        );
      // Waiting for the start moves the pretended clock too: a renewal it began must be over first.
      await Promise.all(renew.mock.results.map(({ value }) => value));
      const original = await findJob();
      for (let step = 0; step < 8; step++) {
        const previous = renew.mock.calls.length;
        now += renewMs;
        await vi.advanceTimersByTimeAsync(renewMs);
        expect(renew.mock.calls.length).toBeGreaterThan(previous);
        expect(
          await Promise.all(renew.mock.results.slice(previous).map(({ value }) => value)),
        ).not.toContain(false);
        await queue.recoverExpired(100);
        const job = await findJob();
        expect(job).toMatchObject({ id: original?.id, status: "running", attempts: 1 });
        expect(new Date(String(job?.lease_expires_at)).getTime()).toBeGreaterThan(now);
      }
      const otherWorker = new Functions({
        jobQueue: queue,
        now: () => new Date(now),
        records: (person) => getRecordService(person),
      });
      await otherWorker.recover(ctx.orgId);
      await otherWorker.runQueued(ctx.orgId, run.id);
      for (const [person, fn] of [
        [ctx, localRule],
        [other.ctx, remoteRule],
      ] as const)
        await withOrg(person, (tx) =>
          functions.enqueue(tx, person.orgId, {
            functionId: fn.id,
            source: "automation",
            userId: person.userId,
            values: {},
          }),
        );
      await vi.waitFor(async () => {
        expect(await functions.runs(ctx, { functionId: localRule.id })).toMatchObject([
          { status: "done" },
        ]);
        expect(await functions.runs(other.ctx, { functionId: remoteRule.id })).toMatchObject([
          { status: "done" },
        ]);
      });
      expect(await functions.getRun(ctx, run.id)).toMatchObject({ status: "running" });
      release();
      await vi.waitFor(async () => {
        expect(await functions.getRun(ctx, run.id)).toMatchObject({ status: "done", writes: 1 });
        expect(await findJob()).toMatchObject({
          id: original?.id,
          status: "succeeded",
          attempts: 1,
        });
      });
      expect(starts).toHaveBeenCalledTimes(1);
      expect(await functions.runs(ctx, { scheduleId: schedule.id })).toHaveLength(1);
    } finally {
      release();
      await worker.stop();
      vi.useRealTimers();
    }
  });

  it("makes up for all missed times with one run", async () => {
    const { ctx, schedule, schedules, restarted, at, runs } = await planned();
    // The server was off for five days; another process starts.
    const later = restarted();
    await at("2027-01-10T12:00:00Z", later);
    expect(await runs()).toHaveLength(1);
    expect((await schedules.get(ctx, schedule.id)).nextRunAt).toBe("2027-01-11T06:00:00.000Z");
    await at("2027-01-10T13:00:00Z", later);
    expect(await runs()).toHaveLength(1);
  });

  it("does not repeat a run that a stopped server cut off, and goes on with the next time", async () => {
    const { ctx, schedules, schedule, restarted, at, runs } = await planned();
    const hang = vi.fn(() => new Promise<never>(() => {}));
    const dying = new Functions({
      records: (to) => getRecordService(to),
      jobQueue,
      now: () => new Date("2027-01-05T06:00:01Z"),
      runCode: hang,
    });
    await schedules.runDue(ctx.orgId, schedule.id, new Date("2027-01-05T06:00:00Z"));
    const id = (await runs())[0]?.id ?? "";
    void dying.runQueued(ctx.orgId, id);
    await vi.waitFor(() => expect(hang).toHaveBeenCalled());
    const fresh = restarted();
    await at("2027-01-05T06:10:00Z", fresh);
    await fresh.functions.recover(ctx.orgId);
    expect(await runs()).toMatchObject([{ status: "running" }]);
    await at("2027-01-05T06:17:00Z", fresh);
    await fresh.functions.recover(ctx.orgId);
    await at("2027-01-05T06:18:00Z", fresh);
    expect(await runs()).toMatchObject([{ status: "failed", reason: "interrupted" }]);
    await at("2027-01-06T06:00:00Z", fresh);
    expect((await runs()).map(({ status }) => status)).toEqual(["done", "failed"]);
  });

  it("puts a lost job back", async () => {
    const { ctx, functions, schedules, restarted, work, at, runs } = await planned();
    // The job is gone without having done anything.
    const lost = createFunctionHandlers(functions, schedules).map((handler) => ({
      ...handler,
      run: async () => {},
    }));
    await work(Date.parse("2027-01-05T06:00:01Z"), lost);
    expect(await runs()).toEqual([]);
    const fresh = restarted();
    await at("2027-01-05T06:01:00Z", fresh);
    await fresh.schedules.recover(ctx.orgId);
    await at("2027-01-05T06:01:01Z", fresh);
    expect(await runs()).toMatchObject([{ status: "done" }]);
  });

  it("moves with the organization's time zone", async () => {
    const { ctx, schedule, schedules, restarted, at, runs } = await planned();
    await setOrganizationTimeZone(ctx, { timeZone: "America/New_York" });
    const fresh = restarted();
    await fresh.schedules.recover(ctx.orgId);
    await fresh.schedules.recover(ctx.orgId);
    expect((await schedules.get(ctx, schedule.id)).nextRunAt).toBe("2027-01-05T14:00:00.000Z");
    await at("2027-01-05T06:00:01Z", fresh);
    expect(await runs()).toEqual([]);
    await at("2027-01-05T14:00:01Z", fresh);
    expect(await runs()).toHaveLength(1);
  });

  it("switches itself off and says why when its owner lost the right", async () => {
    const { ctx, functions, write, schedules, input, at } = await planned({ active: false });
    const { ctx: second } = await addTestMember(ctx, "admin");
    const fn = await write("return 1", { category: "schedule" });
    const own = await schedules.save(second, {
      ...input,
      name: "Second",
      functionId: fn.id,
      active: true,
    });
    await removeMember(ctx, { userId: second.userId });
    await at("2027-01-05T06:00:01Z");
    expect(await functions.runs(ctx, { scheduleId: own.id, failed: true })).toMatchObject([
      { reason: "no_access", scheduleName: "Second" },
    ]);
    expect(await schedules.get(ctx, own.id)).toMatchObject({ active: false, nextRunAt: null });
    // Whoever switches it on answers for it from then on.
    expect(await schedules.setActive(ctx, own.id, true)).toMatchObject({
      ownerId: ctx.userId,
      nextRunAt: "2027-01-06T06:00:00.000Z",
    });
  });

  it("ends after a number of runs, leaves out times while it is off, and can start again", async () => {
    const { ctx, schedule, schedules, at, runs, input } = await planned({
      end: { kind: "after", count: 2 },
    });
    await at("2027-01-05T06:00:00Z");
    await schedules.setActive(ctx, schedule.id, false);
    await at("2027-01-08T06:00:00Z");
    expect(await runs()).toHaveLength(1);
    await schedules.setActive(ctx, schedule.id, true);
    await at("2027-01-09T06:00:00Z");
    expect(await runs()).toHaveLength(2);
    expect(await schedules.get(ctx, schedule.id)).toMatchObject({
      finished: true,
      active: false,
      nextRunAt: null,
    });
    await expect(schedules.setActive(ctx, schedule.id, true)).rejects.toMatchObject({
      messageKey: "scheduleOver",
    });
    const current = await schedules.get(ctx, schedule.id);
    expect(await schedules.save(ctx, { ...input, end: { kind: "never" } }, current)).toMatchObject({
      finished: false,
      nextRunAt: new Date(START + 6 * DAY - 2 * 3_600_000).toISOString(),
    });
  });

  it("refuses times that never come and functions of another kind", async () => {
    const { ctx, schedules, input, write } = await planned();
    const save = (more: object) =>
      problems(schedules.save(ctx, { ...input, name: "Other", ...more }));
    expect(await save({ repeat: { kind: "once" }, startDate: "2026-01-01" })).toEqual({
      startDate: ["past"],
    });
    expect(await save({ end: { kind: "on", date: "2027-01-01" } })).toEqual({
      "end.date": ["before_start"],
    });
    expect(await save({ functionId: (await write("return 1")).id })).toEqual({
      functionId: ["invalid"],
    });
    expect(await save({ name: "DAILY" })).toEqual({ name: ["taken"] });
    expect(await save({ startTime: "25:00", name: "" })).toEqual({
      startTime: ["invalid"],
      name: ["required"],
    });
    const { ctx: member } = await addTestMember(ctx, "member");
    expect(await problems(schedules.list(member))).toBe("forbidden");
    expect(await problems(getFunctionSchedules().remove(member, "x"))).toBe("forbidden");
  });
});

describe("a database that fails a function", () => {
  const broken = () => getDb().execute(sql`SELECT * FROM no_such_table`);
  const run = async (code: string, fails: "get" | "create") => {
    const all = await setup();
    const { ctx, functions, write, rule, lead, work } = all;
    const fn = await write(code, { category: "automation" });
    await rule([call(fn.id)]);
    const options = (functions as unknown as { options: FunctionsOptions }).options;
    const real = options.records;
    const state = { down: true };
    options.records = (person, chain) => {
      const service = real(person, chain);
      const method = service[fails].bind(service) as (...input: unknown[]) => Promise<never>;
      return Object.assign(Object.create(service), {
        [fails]: async (...input: unknown[]) => {
          if (state.down) await broken();
          return method(...input);
        },
      });
    };
    await lead();
    await work();
    const stored = async () =>
      (
        await withOrg(ctx, (tx) =>
          tx.execute(sql`SELECT status, reason FROM function_runs
            WHERE organization_id = ${ctx.orgId}`),
        )
      ).rows;
    return { ...all, state, stored, restore: () => (options.records = real) };
  };

  it("runs it again later when it had changed nothing", async () => {
    const { state, stored, work, restore } = await run(
      `crm.search("Leads", {}); crm.get("Leads", "1");`,
      "get",
    );
    expect(await stored()).toEqual([{ status: "queued", reason: null }]);
    state.down = false;
    await work(Date.now() + 120_000);
    restore();
    // The record of the second line is not there: an ordinary failure of the code.
    expect(await stored()).toEqual([{ status: "failed", reason: expect.any(String) }]);
  });

  it("does not repeat one that had written or may have", async () => {
    const { stored, work, restore } = await run(
      `crm.create("Leads", { Last_Name: "Yeni", Company: "Mep" });`,
      "create",
    );
    await work(Date.now() + 120_000);
    restore();
    expect(await stored()).toEqual([{ status: "failed", reason: "interrupted" }]);
  });
});
