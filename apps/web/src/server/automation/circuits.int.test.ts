import { type OrgContext, removeMember, withOrg } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import {
  CIRCUIT_LIMITS,
  type CircuitDefinition,
  CircuitEngine,
  type CircuitState,
  createCircuitHandlers,
  type StateKind,
  type StateOf,
} from "@crm/core/circuits";
import type { AppError, ValidationError } from "@crm/core/errors";
import { PostgresJobQueue } from "@crm/core/jobs";
import { addAccessTestMember, createTestOrganization, runDueJobs } from "@crm/core/testing";
import { sql } from "@crm/db";
import { describe, expect, it } from "vitest";
import { getActionLibrary, getAutomation, getAutomationRules } from "@/lib/automation";
import { getBlueprintSetup } from "@/lib/blueprints";
import { getCircuits } from "@/lib/circuits";
import { getFunctions, personRecords } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { jobCatalog } from "./queue";
import { jobHandlers } from "./runtime";

const flow = { inputPath: "$", resultPath: "$", outputPath: "$", to: null };
const onFailure = { retries: 0, delaySeconds: 10, fallback: null };
/** A state with everything it needs; `values` says what matters in the test. */
function state<K extends StateKind>(kind: K, id: string, values: Partial<StateOf<K>> = {}) {
  const own: Record<StateKind, object> = {
    function: { functionId: "", arguments: [], ...flow, onFailure },
    circuit: { circuitId: "", ...flow, onFailure },
    record: { module: "Leads", recordPath: "$.id", ...flow, onFailure },
    user: { userPath: null, ...flow, onFailure },
    organization: flow,
    pass: flow,
    branch: { cases: [], otherwise: null },
    parallel: { paths: [], ...flow, onFailure },
    batch: { itemsPath: "$.items", start: null, together: 2, ...flow, onFailure },
    wait: { until: { kind: "time", amount: 1, unit: "days" }, to: null },
    success: { outputPath: "$" },
    failure: { error: "Stop", message: "" },
  };
  return { kind, id, name: id, x: 0, y: 0, ...own[kind], ...values } as unknown as CircuitState;
}
const circuit = (...states: CircuitState[]): CircuitDefinition => ({
  start: states[0]?.id ?? null,
  states,
});

async function setup() {
  const { ctx } = await createTestOrganization();
  const circuits = getCircuits();
  let count = 0;
  const write = async (code: string, names: string[] = []) => {
    count++;
    const made = await getFunctions().create(ctx, {
      name: `Function ${count}`,
      apiName: `function_${count}`,
      description: "",
      category: "standalone",
    });
    const args = names.map((name) => ({ name, type: "map" as const, value: null }));
    await getFunctions().save(ctx, made.id, { code, arguments: args }, made.revision);
    return made.id;
  };
  const make = async (definition: CircuitDefinition, by = ctx) => {
    const name = `Circuit ${++count}`;
    const made = await circuits.create(by, { name, description: "" });
    return circuits.publish(by, made.id, made.revision, {
      head: { name, description: "" },
      definition,
    });
  };
  /** Does everything that is due, now or so many milliseconds ahead. */
  const work = async (ahead = 0, handlers = jobHandlers()) => {
    const result = await runDueJobs({
      queue: new PostgresJobQueue(
        jobCatalog,
        () => Date.now() + ahead,
        () => 1,
      ),
      catalog: jobCatalog,
      handlers,
      organizationId: ctx.orgId,
    });
    await getAutomation().idle();
    return result;
  };
  const test = async (definition: CircuitDefinition, input: unknown = {}, by = ctx) => {
    const { id } = await circuits.create(by, { name: `Circuit ${++count}`, description: "" });
    return (await circuits.test(by, id, { definition, input, name: "" })).runId;
  };
  /** Runs a definition as far as it goes by itself. */
  const run = async (definition: CircuitDefinition, input: unknown = {}, by = ctx) => {
    const id = await test(definition, input, by);
    await work();
    return circuits.run(ctx, id);
  };
  const lead = (fields: Record<string, string> = {}, by = ctx) =>
    getRecordService(by).create("Leads", {
      Last_Name: "Yılmaz",
      Company: "Mep",
      Owner: by.userId,
      ...fields,
    });
  const functionRuns = () => getFunctions().runs(ctx);
  return { ctx, circuits, write, make, work, test, run, lead, functionRuns };
}
/** Somebody who manages automation without being an administrator. */
async function manager(ctx: OrgContext) {
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const { id, permissions } = await cloneProfile(ctx, {
    sourceProfileId: standard?.id ?? "",
    name: "Automation",
  });
  await updateProfile(ctx, {
    profileId: id,
    permissions: { ...permissions, admin: { ...permissions.admin, manageAutomation: true } },
  });
  return (await addAccessTestMember(ctx, { profile: id })).ctx;
}
const problems = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: ValidationError) => error.fieldErrors ?? (error as AppError).code,
  );
/** Which states a run went through, in order. */
const trail = ({ log }: { log: readonly { stateId: string; status: string }[] }) =>
  log.map(({ stateId, status }) => `${stateId}:${status}`);

describe("circuits", () => {
  it("carries data from state to state through the paths of each", async () => {
    const { run, write } = await setup();
    const double = await write("return { twice: order.amount * 2 }", ["order"]);
    const result = await run(
      circuit(
        state("pass", "start", { value: { level: 3 }, resultPath: "$.extra", to: "sum" }),
        state("function", "sum", {
          functionId: double,
          arguments: [{ name: "order", from: { kind: "path", path: "$.order" } }],
          resultPath: "$.result",
          to: "check",
        }),
        state("branch", "check", {
          cases: [
            {
              id: "big",
              match: "all",
              conditions: [
                { path: "$.result.twice", comparator: "greater_than", value: "50" },
                { path: "$.extra.level", comparator: "equal", value: "3" },
              ],
              to: "end",
            },
          ],
          otherwise: "no",
        }),
        state("success", "end", { outputPath: "$.result" }),
        state("failure", "no"),
      ),
      { order: { amount: 40 } },
    );
    expect(result).toMatchObject({ status: "done", output: { twice: 80 }, source: "test" });
    expect(trail(result)).toEqual(["start:done", "sum:done", "check:done", "end:done"]);
  });

  it("reads a record, a person and the organization with the rights of its person", async () => {
    const { ctx, run, lead } = await setup();
    const { id } = await lead({ Company: "Delta" });
    const definition = circuit(
      state("record", "lead", { resultPath: "$.lead", to: "who" }),
      state("user", "who", { userPath: "$.lead.Owner", resultPath: "$.who", to: "org" }),
      state("organization", "org", { resultPath: "$.org" }),
    );
    expect((await run(definition, { id })).output).toMatchObject({
      lead: { id, module: "Leads", Company: "Delta" },
      who: { id: ctx.userId },
      org: { id: ctx.orgId },
    });
    expect(await run(definition, { id: "nope" })).toMatchObject({
      status: "failed",
      reason: "record_unavailable",
    });
    expect(await run(definition, {})).toMatchObject({ status: "failed", reason: "path_empty" });
  });

  it("goes parallel ways and joins what they gave", async () => {
    const { run } = await setup();
    const result = await run(
      circuit(
        state("parallel", "both", {
          paths: [
            { id: "p1", start: "a" },
            { id: "p2", start: "b" },
          ],
          resultPath: "$.both",
          to: "end",
        }),
        state("pass", "a", { value: "A" }),
        state("pass", "b", { value: "B", to: "c" }),
        state("success", "c"),
        state("success", "end"),
      ),
      { x: 1 },
    );
    expect(result).toMatchObject({ status: "done", output: { x: 1, both: ["A", "B"] } });
    expect(result.log.map(({ within, item }) => [within, item])).toEqual([
      [null, null],
      [1, 0],
      [1, 1],
      [1, 1],
      [null, null],
    ]);
  });

  it("does the items of a batch a few at a time, in order", async () => {
    const { run, write } = await setup();
    const fn = await write("return n.value + 1", ["n"]);
    const items = [1, 2, 3, 4, 5].map((value) => ({ value }));
    const result = await run(
      circuit(
        state("batch", "each", { start: "add", resultPath: "$.sums" }),
        state("function", "add", {
          functionId: fn,
          arguments: [{ name: "n", from: { kind: "path", path: "$" } }],
        }),
      ),
      { items },
    );
    expect(result).toMatchObject({ status: "done", output: { sums: [2, 3, 4, 5, 6] } });
    expect(
      await run(circuit(state("batch", "each", { start: "add" }), state("pass", "add")), {}),
    ).toMatchObject({ status: "failed", reason: "not_a_list" });
  });

  it("tries again, then takes the way out with what went wrong", async () => {
    const { ctx, circuits, write, functionRuns } = await setup();
    const bad = await write("throw new Error('no stock')");
    let ahead = 0;
    const clock = () => Date.now() + ahead;
    const engine = new CircuitEngine({
      jobQueue: new PostgresJobQueue(jobCatalog, clock),
      functions: getFunctions(),
      records: (who) => personRecords(who, { rootId: null, path: [] }),
      now: () => new Date(clock()),
    });
    const handlers = [
      ...jobHandlers().filter(({ kind }) => kind !== "circuit_run"),
      ...createCircuitHandlers(engine),
    ];
    const { id } = await circuits.create(ctx, { name: "Retry", description: "" });
    const { runId } = await circuits.test(ctx, id, {
      name: "",
      input: { order: 7 },
      definition: circuit(
        state("function", "take", {
          functionId: bad,
          onFailure: { retries: 2, delaySeconds: 60, fallback: "sorry" },
        }),
        state("pass", "sorry"),
      ),
    });
    for (let round = 0; round < 3; round++) {
      await runDueJobs({
        queue: new PostgresJobQueue(jobCatalog, clock),
        catalog: jobCatalog,
        handlers,
        organizationId: ctx.orgId,
      });
      ahead += 61_000;
    }
    const result = await circuits.run(ctx, runId);
    expect(result).toMatchObject({
      status: "done",
      output: { order: 7, error: { state: "take", reason: "function_failed" } },
    });
    expect(result.log.map(({ stateId, attempt, settled }) => [stateId, attempt, settled])).toEqual([
      ["take", 1, true],
      ["take", 2, true],
      ["take", 3, true],
      ["sorry", 1, false],
    ]);
    expect(await functionRuns()).toHaveLength(3);
  });

  it("waits as a row and one job, over a restart, and goes on when the time has come", async () => {
    const { ctx, circuits, test, work } = await setup();
    const runId = await test(
      circuit(
        state("wait", "wait", { until: { kind: "time", amount: 2, unit: "days" }, to: "end" }),
        state("success", "end"),
      ),
      { n: 1 },
    );
    await work();
    const { log, status } = await circuits.run(ctx, runId);
    expect([status, log[0]?.status]).toEqual(["running", "waiting"]);
    const due = Date.parse(log[0]?.dueAt ?? "");
    expect(due - Date.now()).toBeGreaterThan(47 * 3_600_000);
    // Nothing else happens until then, however often somebody looks.
    await circuits.engine.recover(ctx.orgId);
    await work();
    // The queue is lost and another process starts two days later.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM jobs WHERE organization_id = ${ctx.orgId}`),
    );
    const later = new CircuitEngine({
      jobQueue: new PostgresJobQueue(jobCatalog, () => due + 1),
      functions: getFunctions(),
      records: (who) => personRecords(who, { rootId: null, path: [] }),
      now: () => new Date(due + 1),
    });
    await later.recover(ctx.orgId);
    await work(due + 1 - Date.now(), createCircuitHandlers(later));
    expect(await circuits.run(ctx, runId)).toMatchObject({ status: "done", output: { n: 1 } });
  });

  it("refuses a wait of more than thirty days", async () => {
    const { run } = await setup();
    expect(
      await run(circuit(state("wait", "w", { until: { kind: "time", amount: 31, unit: "days" } }))),
    ).toMatchObject({ status: "failed", reason: "wait_time" });
  });

  it("never does a step twice, however often and however many at a time its job is delivered", async () => {
    const { ctx, circuits, test, work, write, functionRuns } = await setup();
    const fn = await write("crm.create('Leads', { Last_Name: 'Once', Company: 'X' }); return 1");
    const runId = await test(
      circuit(state("function", "f", { functionId: fn, to: "p" }), state("pass", "p")),
    );
    const again = () => Promise.all([1, 2, 3].map(() => circuits.engine.advance(ctx.orgId, runId)));
    await again();
    await work();
    await again();
    const { log, status } = await circuits.run(ctx, runId);
    expect(status).toBe("done");
    expect(log).toHaveLength(2);
    expect(await functionRuns()).toHaveLength(1);
  });

  it("does not repeat a function that was cut off, but goes on when an administrator says so", async () => {
    const { ctx, circuits, test, write, work } = await setup();
    const fn = await write("return 5");
    const runId = await test(
      circuit(
        state("pass", "first", { to: "f" }),
        state("function", "f", {
          functionId: fn,
          onFailure: { retries: 5, delaySeconds: 1, fallback: null },
        }),
      ),
    );
    await circuits.engine.advance(ctx.orgId, runId);
    const [started] = await getFunctions().runs(ctx);
    await getFunctions().interrupted(ctx.orgId, started?.id ?? "");
    await circuits.engine.advance(ctx.orgId, runId);
    expect(await circuits.run(ctx, runId)).toMatchObject({
      status: "failed",
      reason: "interrupted",
    });
    await circuits.retry(ctx, runId);
    await work();
    const done = await circuits.run(ctx, runId);
    expect(done).toMatchObject({ status: "done", output: 5 });
    // The first state was not done again.
    expect(trail(done)).toEqual(["first:done", "f:failed", "f:done"]);
    expect(await problems(circuits.retry(ctx, runId))).toBe("conflict");
  });

  it("ends the other ways when one fails, and takes them up again", async () => {
    const { ctx, circuits, test, write, work } = await setup();
    const fn = await write("if (!ok.now) throw new Error('later'); return 'fine'", ["ok"]);
    const runId = await test(
      circuit(
        state("parallel", "both", {
          paths: [
            { id: "p1", start: "wait" },
            { id: "p2", start: "f" },
          ],
        }),
        state("wait", "wait"),
        state("function", "f", { functionId: fn }),
      ),
    );
    await work();
    const failed = await circuits.run(ctx, runId);
    expect(failed).toMatchObject({ status: "failed", reason: "path_failed" });
    expect(trail(failed)).toEqual(["both:failed", "wait:stopped", "f:failed"]);
    await circuits.retry(ctx, runId);
    expect(trail(await circuits.run(ctx, runId))).toEqual([
      "both:waiting",
      "wait:waiting",
      "f:failed",
      "f:ready",
    ]);
  });

  it("stops a run with the circuits and functions it started", async () => {
    const { ctx, circuits, make, test, write } = await setup();
    const fn = await write("return 1");
    const inner = await make(circuit(state("function", "f", { functionId: fn })));
    const runId = await test(circuit(state("circuit", "c", { circuitId: inner.id })));
    await circuits.engine.advance(ctx.orgId, runId);
    const [child] = await circuits.runs(ctx, { circuitId: inner.id });
    expect(child).toMatchObject({ source: "circuit", parentRunId: runId, status: "running" });
    await circuits.engine.advance(ctx.orgId, child?.id ?? "");
    expect(await problems(circuits.stop(ctx, child?.id ?? ""))).toBe("conflict");
    expect(await circuits.stop(ctx, runId)).toMatchObject({
      status: "stopped",
      stoppedBy: ctx.userId,
    });
    expect((await circuits.runs(ctx, { circuitId: inner.id }))[0]?.status).toBe("stopped");
    expect((await getFunctions().runs(ctx))[0]).toMatchObject({
      status: "failed",
      reason: "cancelled",
    });
  });

  it("waits for a circuit inside and gets what it gave", async () => {
    const { run, make } = await setup();
    const inner = await make(circuit(state("pass", "p", { value: 42 })));
    expect(
      await run(circuit(state("circuit", "c", { circuitId: inner.id, resultPath: "$.answer" }))),
    ).toMatchObject({ status: "done", output: { answer: 42 } });
  });

  it("ends a circle after its steps, and a circuit that would start itself", async () => {
    const { ctx, circuits, make, run, work } = await setup();
    const endless = await run(
      circuit(state("pass", "a", { to: "b" }), state("pass", "b", { to: "a" })),
    );
    expect(endless).toMatchObject({ status: "failed", reason: "step_limit" });
    expect(endless.steps).toBe(CIRCUIT_LIMITS.steps + 1);

    const a = await make(circuit(state("pass", "p")));
    const b = await make(circuit(state("circuit", "c", { circuitId: a.id })));
    await circuits.publish(ctx, a.id, a.revision, {
      head: a,
      definition: circuit(state("circuit", "c", { circuitId: b.id })),
    });
    const { runId } = await circuits.test(ctx, a.id, {
      definition: circuit(state("circuit", "c", { circuitId: b.id })),
      input: {},
      name: "",
    });
    await work();
    expect(await circuits.run(ctx, runId)).toMatchObject({
      status: "failed",
      reason: "circuit_failed",
    });
    expect(await circuits.runs(ctx, { status: "running" })).toEqual([]);
  });

  it("is started by a rule in the name of whoever published it, once in a chain", async () => {
    const { ctx, circuits, make, work, write, lead } = await setup();
    const fn = await write(
      "crm.update('Leads', it.id, { Description: 'from the circuit' }); return 1",
      ["it"],
    );
    const made = await make(
      circuit(
        state("function", "f", {
          functionId: fn,
          arguments: [{ name: "it", from: { kind: "path", path: "$" } }],
        }),
      ),
    );
    const rule = await getAutomationRules().saveWorkflow(ctx, {
      module: "Leads",
      name: "Start",
      description: "",
      active: true,
      trigger: { kind: "record", on: "create_or_edit", repeat: true },
      branches: [
        { criteria: null, actions: [{ kind: "circuit", circuitId: made.id }], scheduled: [] },
      ],
    });
    const record = await lead();
    await getAutomation().idle();
    await work();
    expect(await getRecordService(ctx).get("Leads", record.id)).toMatchObject({
      fields: { Description: "from the circuit" },
    });
    const runs = await circuits.runs(ctx);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ source: "automation", userId: ctx.userId, status: "done" });
    const [run] = await getAutomationRules().runs(ctx, rule.id);
    expect(run?.actions[0]).toMatchObject({ state: "done", circuitRunId: runs[0]?.id });
    // It cannot vanish while the rule starts it.
    await expect(circuits.remove(ctx, made.id)).rejects.toMatchObject({
      messageValues: { names: "Start" },
    });
  });

  it("refuses to publish what cannot work, and keeps what it names", async () => {
    const { ctx, circuits, make, write } = await setup();
    const publish = (...states: CircuitState[]) => problems(make(circuit(...states)));
    const at = (code: string, place = "states.0") => ({ [place]: [code] });
    expect(await problems(make({ start: null, states: [] }))).toEqual(at("start", "start"));
    expect(await publish(state("function", "f"))).toEqual(at("function"));
    expect(await publish(state("circuit", "c"))).toEqual(at("circuit"));
    expect(await publish(state("record", "r", { module: "Nope" }))).toEqual(at("module"));
    expect(await publish(state("pass", "a", { to: "gone" }))).toEqual(at("target"));
    expect(
      await publish(
        state("parallel", "p", {
          paths: [
            { id: "1", start: "a" },
            { id: "2", start: "b" },
          ],
          to: "end",
        }),
        state("pass", "a", { to: "end" }),
        state("pass", "b"),
        state("success", "end"),
      ),
    ).toEqual(at("path_shared"));
    const fn = await write("return 1");
    const made = await make(circuit(state("function", "f", { functionId: fn })));
    expect(await getFunctions().uses(ctx, fn)).toEqual([
      { kind: "circuit", id: made.id, name: made.name },
    ]);
    expect(await problems(getFunctions().remove(ctx, fn))).toBe("conflict");
    expect(await problems(circuits.setActive(ctx, made.id, false))).toBe("allowed");
  });

  it("is for those who manage automation; functions and the data of others for administrators", async () => {
    const { ctx, circuits, make, test, work, write } = await setup();
    const { ctx: member } = await addAccessTestMember(ctx, { profile: "standard" });
    expect(await problems(circuits.list(member))).toBe("forbidden");
    expect(await problems(circuits.runs(member))).toBe("forbidden");
    const runId = await test(circuit(state("pass", "p")), { password: "geheim99", n: 1 });
    await work();
    // Values with secret names are never shown, not even to administrators.
    expect((await circuits.run(ctx, runId)).input).toEqual({ password: "•••", n: 1 });
    expect(await problems(circuits.stop(member, runId))).toBe("forbidden");

    const { ctx: other } = await createTestOrganization();
    expect(await circuits.runs(other)).toEqual([]);
    expect(await problems(circuits.run(other, runId))).toBe("not_found");
    const made = await make(circuit(state("function", "f", { functionId: await write("1") })));
    expect(await problems(circuits.get(other, made.id))).toBe("not_found");
    const foreign = await circuits.create(other, { name: "X", description: "" });
    expect(
      await problems(
        circuits.publish(other, foreign.id, foreign.revision, {
          head: { name: "X", description: "" },
          definition: circuit(state("circuit", "c", { circuitId: made.id })),
        }),
      ),
    ).toEqual({ "states.0": ["circuit"] });
  });

  it("is kept as an action too", async () => {
    const { ctx, make } = await setup();
    const made = await make(circuit(state("pass", "p")));
    const saved = await getActionLibrary().save(ctx, {
      module: "Leads",
      name: "Go",
      description: "",
      action: { kind: "circuit", circuitId: made.id },
    });
    expect((await getCircuits().list(ctx))[0]?.uses).toEqual([
      { kind: "action", id: saved.id, name: "Go" },
    ]);
  });

  it("does not repeat what was cut off inside a path or a circuit either", async () => {
    const { ctx, circuits, make, test, work, write, functionRuns } = await setup();
    const fn = await write("return 5");
    const onFailure = { retries: 3, delaySeconds: 1, fallback: null };
    const inner = await make(circuit(state("function", "f", { functionId: fn })));
    const cutOff = async (definition: CircuitDefinition) => {
      const before = new Set((await functionRuns()).map(({ id }) => id));
      const runId = await test(definition, { items: [1] });
      await circuits.engine.advance(ctx.orgId, runId);
      for (const child of await circuits.runs(ctx, { circuitId: inner.id, status: "running" }))
        await circuits.engine.advance(ctx.orgId, child.id);
      const started = (await functionRuns()).filter(({ id }) => !before.has(id));
      expect(started).toHaveLength(1);
      await getFunctions().interrupted(ctx.orgId, started[0]?.id ?? "");
      await work(60_000);
      expect(await circuits.run(ctx, runId)).toMatchObject({
        status: "failed",
        reason: "interrupted",
      });
      expect(await functionRuns()).toHaveLength(before.size + 1);
      // Somebody decides, and it goes on inside where it stopped.
      await circuits.retry(ctx, runId);
      await work(120_000);
      expect(await circuits.run(ctx, runId)).toMatchObject({ status: "done" });
      expect(await functionRuns()).toHaveLength(before.size + 2);
    };
    await cutOff(
      circuit(
        state("batch", "each", { start: "f", onFailure }),
        state("function", "f", { functionId: fn }),
      ),
    );
    await cutOff(circuit(state("circuit", "c", { circuitId: inner.id, onFailure })));
  });

  it("is put into a blueprint by administrators only, as into a rule", async () => {
    const { ctx, make } = await setup();
    const member = await manager(ctx);
    const made = await make(circuit(state("pass", "p")));
    const { id: actionId } = await getActionLibrary().save(ctx, {
      module: "Leads",
      name: "Go",
      description: "",
      action: { kind: "circuit", circuitId: made.id },
    });
    const head = { name: "Process", description: "" };
    const definition = {
      criteria: null,
      continuous: false,
      states: ["", "Contacted"].map((value) => ({ value, x: 0, y: 0 })),
      transitions: [
        {
          id: "call",
          name: "Call",
          color: "blue",
          description: "",
          common: false,
          fromAll: false,
          from: [""],
          to: "Contacted",
          x: 0,
          y: 0,
          before: { owners: [{ kind: "record_owner" }], criteria: null },
          during: [],
          after: [{ kind: "saved", actionId }],
        },
      ],
    };
    const blueprints = getBlueprintSetup();
    const draft = await blueprints.create(member, {
      ...head,
      module: "Leads",
      field: "Lead_Status",
      criteria: null,
      continuous: false,
    });
    const publish = (by: OrgContext, revision: number) =>
      blueprints.publish(by, draft.id, revision, { head, definition });
    expect(await problems(publish(member, draft.revision))).toEqual({
      "transitions.0.after.0": ["circuit_admin"],
    });
    const { blueprint } = await publish(ctx, draft.revision);
    // What an administrator put there may stay when somebody else changes the rest.
    expect(await problems(publish(member, blueprint.revision))).toBe("allowed");
  });

  it("gives nobody more than the rights of the person of the run", async () => {
    const { ctx, circuits, make, run, write, lead, work } = await setup();
    const member = await manager(ctx);
    const secret = await lead();
    const look = circuit(state("record", "r", { recordPath: "$.id" }));
    expect(await run(look, { id: secret.id }, member)).toMatchObject({
      status: "failed",
      reason: "record_unavailable",
    });
    // An administrator's circuit inside one's own does not lend the administrator's rights.
    const inner = await make(circuit(state("function", "f", { functionId: await write("1") })));
    const outer = await run(circuit(state("circuit", "c", { circuitId: inner.id })), {}, member);
    expect(outer).toMatchObject({ status: "failed", reason: "circuit_failed" });
    expect((await circuits.runs(ctx, { circuitId: inner.id }))[0]).toMatchObject({
      status: "failed",
      reason: "no_access",
    });
    // Whoever published it has left: a rule still starts it, and it reads nothing any more.
    const published = await make(look, member);
    await getAutomationRules().saveWorkflow(ctx, {
      module: "Leads",
      name: "Start",
      description: "",
      active: true,
      trigger: { kind: "record", on: "create", repeat: false },
      branches: [
        { criteria: null, actions: [{ kind: "circuit", circuitId: published.id }], scheduled: [] },
      ],
    });
    await removeMember(ctx, { userId: member.userId });
    await lead();
    await getAutomation().idle();
    await work();
    expect((await circuits.runs(ctx, { circuitId: published.id }))[0]).toMatchObject({
      status: "failed",
      reason: "no_access",
    });
  });

  it("keeps every table to its organization, whatever a query forgets", async () => {
    const { ctx, run, make } = await setup();
    await make(circuit(state("pass", "p")));
    await run(circuit(state("pass", "p")));
    const { ctx: other } = await createTestOrganization();
    const count = (at: OrgContext, table: string) =>
      withOrg(at, async (tx) => {
        // The role of the application; the tests connect with one that sees every row.
        await tx.execute(sql`SET LOCAL ROLE crm_app`);
        return (await tx.execute(sql`SELECT 1 FROM ${sql.identifier(table)}`)).rows.length;
      });
    const own = ["circuits", "circuit_runs", "circuit_steps"];
    for (const table of own) expect(await count(ctx, table)).toBeGreaterThan(0);
    for (const table of [
      ...own,
      "automation_actions",
      "connected_workflows",
      "connected_records",
      "signals",
      "signal_definitions",
      "signal_settings",
      "signal_preferences",
    ])
      expect([table, await count(other, table)]).toEqual([table, 0]);
  });

  it("publishes one of two versions that arrive together", async () => {
    const { ctx, circuits } = await setup();
    const { id, revision } = await circuits.create(ctx, { name: "Race", description: "" });
    const head = { name: "Race", description: "" };
    const outcomes = await Promise.all(
      ["a", "b", "c"].map((name) =>
        problems(
          circuits.publish(ctx, id, revision, { head, definition: circuit(state("pass", name)) }),
        ),
      ),
    );
    expect(outcomes.sort()).toEqual(["allowed", "conflict", "conflict"]);
    expect((await circuits.get(ctx, id)).version).toBe(1);
  });

  it("leaves out characters that cannot be stored", async () => {
    const { ctx, circuits, make } = await setup();
    const made = await make(circuit(state("pass", "p", { value: { a: "x\0y\ud800" } })));
    expect((await circuits.get(ctx, made.id)).published?.states[0]).toMatchObject({
      value: { a: "xy" },
    });
  });
});
