import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { RuleAction, WorkflowRuleInput } from "@crm/core/automation";
import { PostgresJobQueue } from "@crm/core/jobs";
import { countUnseen, recordSignals } from "@crm/core/signals";
import { createTestOrganization, runDueJobs } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { getCadences } from "@/lib/cadences";
import { getJourneys } from "@/lib/journeys";
import { getRecordService } from "@/lib/records";
import { getSignals, signalReader } from "@/lib/signals";
import { jobCatalog } from "./queue";
import { jobHandlers } from "./runtime";

const HOUR = 3_600_000;

/** The application's own wiring; `work` is the worker's round some hours from now. */
async function setup() {
  const { ctx } = await createTestOrganization();
  const records = getRecordService(ctx);
  const lead = () =>
    records.create("Leads", { Last_Name: "Yılmaz", Company: "Mep", Owner: ctx.userId });
  const rule = (
    name: string,
    module: WorkflowRuleInput["module"],
    trigger: WorkflowRuleInput["trigger"],
    actions: RuleAction[],
  ) =>
    getAutomationRules().saveWorkflow(ctx, {
      module,
      name,
      description: "",
      active: true,
      trigger,
      branches: [{ criteria: null, actions, scheduled: [] }],
    });
  const work = (hours: number) =>
    runDueJobs({
      queue: new PostgresJobQueue(
        jobCatalog,
        () => Date.now() + hours * HOUR,
        () => 1,
      ),
      catalog: jobCatalog,
      handlers: jobHandlers(),
      organizationId: ctx.orgId,
    });
  const tasks = async (subject: string) => {
    const page = await records.list("Tasks", {
      viewId: "all-tasks",
      page: 1,
      perPage: 100,
      filters: { field: "Subject", comparator: "equal", value: subject },
    });
    return page.records;
  };
  const runs = (id: string) => getAutomationRules().runs(ctx, id);
  return { ctx, records, lead, rule, work, tasks, runs };
}

const set = (field: string, value: string): RuleAction => ({ kind: "field_update", field, value });

async function followUp(ctx: OrgContext, leadId: string) {
  const cadences = getCadences();
  const cadence = await cadences.createCadence(ctx, { name: "Follow up", module: "Leads" });
  await cadences.updateCadenceDraft(ctx, cadence.id, {
    steps: ["first", "second"].map((id) => ({
      id,
      kind: "task" as const,
      delay: { amount: 10, unit: "minutes" as const },
      subject: `Step ${id}`,
      dueOffsetDays: 0,
      priority: "Normal" as const,
    })),
  });
  await cadences.publishCadence(ctx, cadence.id);
  await cadences.activateCadence(ctx, cadence.id);
  await cadences.enrollRecord(
    ctx,
    { cadenceId: cadence.id, recordModule: "Leads", recordId: leadId },
    { accessSnapshot: await getAccessSnapshot(ctx), recordService: getRecordService(ctx) },
  );
}

it("cadence tasks start rules, and a task made by a rule leaves the cadence going", async () => {
  const { ctx, lead, rule, work, tasks, runs } = await setup();
  const saved = await rule("Answer", "Tasks", { kind: "record", on: "create", repeat: true }, [
    set("Description", "by rule"),
    {
      kind: "create_task",
      subject: "From rule",
      dueInDays: 1,
      priority: null,
      status: null,
      ownerId: null,
      description: "",
    },
  ]);
  await followUp(ctx, (await lead()).id);
  expect((await work(1)).failures).toEqual([]);
  expect((await work(2)).failures).toEqual([]);
  for (const step of ["Step first", "Step second"])
    expect((await tasks(step)).map(({ fields }) => fields.Description)).toEqual(["by rule"]);
  // One answer per step: the rule's own task does not start the rule again.
  expect(await tasks("From rule")).toHaveLength(2);
  expect(await runs(saved.id)).toMatchObject([{ status: "done" }, { status: "done" }]);
  expect(await work(48)).toEqual({ done: 0, failures: [] });
});

it("the end of a cadence is a signal to the owner of the record", async () => {
  const { ctx, lead, work } = await setup();
  await getSignals().saveSettings(ctx, [
    { source: "cadence_finished", enabled: true, alsoNotify: [] },
  ]);
  const { id } = await lead();
  await followUp(ctx, id);
  await work(1);
  await work(2);
  await work(3);
  const { signals } = await recordSignals(ctx, () => signalReader(ctx), { module: "Leads", id });
  expect(signals.map(({ source }) => source)).toEqual(["cadence_finished"]);
  expect(await countUnseen(ctx, () => signalReader(ctx))).toEqual({ count: 1 });
});

async function publish(ctx: OrgContext, draft: object) {
  const journeys = getJourneys();
  const journey = await journeys.createJourney(ctx, { name: "Journey", module: "Leads" });
  await journeys.updateJourneyDraft(ctx, journey.id, draft);
  await journeys.publishJourney(ctx, journey.id);
  await journeys.activateJourney(ctx, journey.id);
}
const state = (id: string, more: object = {}) => ({
  id,
  name: id,
  isStart: id === "start",
  actions: [],
  ...more,
});
const write = (value: string, timing: unknown = "immediate") => [
  { id: `write-${value}`, kind: "field_update", timing, field: "City", value },
];

it("a journey and rules that push each other stop after one turn", async () => {
  const { ctx, records, lead, rule, runs } = await setup();
  const move = (from: string, to: string) => ({
    id: `${from}-${to}`,
    from,
    to,
    trigger: "record_updated",
    actions: write(to),
  });
  await publish(ctx, {
    states: [state("start"), state("ping"), state("pong")],
    transitions: [move("start", "ping"), move("ping", "pong"), move("pong", "ping")],
  });
  // Each rule answers the journey's write with a real change, which moves the journey on.
  const answer = (value: string, answered: string) =>
    rule(
      `Answer ${value}`,
      "Leads",
      { kind: "field", fields: [{ field: "City", to: value }], match: "any", repeat: true },
      [set("State", answered)],
    );
  const ping = await answer("ping", "Bursa");
  const pong = await answer("pong", "Ankara");
  const { id } = await lead();
  await records.update("Leads", id, { Company: "One" });
  expect(await runs(ping.id)).toHaveLength(1);
  expect(await runs(pong.id)).toHaveLength(1);
  // Journey, rule, journey, rule, journey: its last write finds that both rules had their turn.
  expect((await records.get("Leads", id)).fields).toMatchObject({ City: "ping", State: "Ankara" });
  // A new change by a person starts afresh.
  await records.update("Leads", id, { Company: "Two" });
  expect(await runs(pong.id)).toHaveLength(2);
});

it("remembers across a journey's delay which rule led to it", async () => {
  const { ctx, records, lead, rule, work, runs } = await setup();
  await publish(ctx, {
    states: [
      state("start"),
      state("wait", { actions: write("later", { amount: 2, unit: "days" }) }),
    ],
    transitions: [
      {
        id: "begin",
        from: "start",
        to: "wait",
        trigger: "record_updated",
        criteria: {
          kind: "criteria",
          criteria: { field: "State", comparator: "equal", value: "Bursa" },
        },
      },
    ],
  });
  const changed = (to?: string): WorkflowRuleInput["trigger"] => ({
    kind: "field",
    fields: [{ field: "City", ...(to ? { to } : {}) }],
    match: "any",
    repeat: true,
  });
  const first = await rule("First", "Leads", changed(), [set("State", "Bursa")]);
  const other = await rule("Other", "Leads", changed("later"), [set("Street", "by rule")]);
  const { id } = await lead();
  await records.update("Leads", id, { City: "now" });
  expect((await work(47)).done).toBe(0);
  expect((await work(49)).failures).toEqual([]);
  expect((await records.get("Leads", id)).fields).toMatchObject({
    City: "later",
    Street: "by rule",
  });
  expect(await runs(first.id)).toHaveLength(1);
  expect(await runs(other.id)).toHaveLength(1);
});

it("every occurrence of a repeating task starts the rules once", async () => {
  const { ctx, records, rule, work, tasks, runs } = await setup();
  const saved = await rule(
    "Mark",
    "Tasks",
    { kind: "record", on: "create_or_edit", repeat: true },
    [set("Description", "by rule")],
  );
  await records.create("Tasks", {
    Subject: "Daily",
    Status: "Not Started",
    Owner: ctx.userId,
    Due_Date: new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10),
    Recurring_Activity: { RRULE: "FREQ=DAILY" },
  });
  expect((await work(1)).failures).toEqual([]);
  const made = await tasks("Daily");
  expect(made.length).toBeGreaterThan(3);
  expect(made.every(({ fields }) => fields.Description === "by rule")).toBe(true);
  expect(await runs(saved.id)).toHaveLength(made.length);
  await work(2);
  expect(await runs(saved.id)).toHaveLength(made.length);
});
