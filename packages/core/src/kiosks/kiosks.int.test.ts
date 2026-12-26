// biome-ignore-all lint/suspicious/noTemplateCurlyInString: references in kiosk texts look like this
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccessSnapshot, profileChoices } from "../access";
import {
  LocalDiskBlobStore,
  sweepRecordFiles,
  uploadedKioskFiles,
  uploadedRecordFiles,
  uploadRecordFile,
} from "../attachments";
import { BlueprintRunner, blueprintKioskUses } from "../blueprints";
import {
  publishTestBlueprint,
  testDefinition,
  testSetup,
  testTransition,
} from "../blueprints/testing";
import {
  complianceSettings,
  saveComplianceSettings,
  saveHealthSettings,
  setStopped,
} from "../compliance";
import { NO_HEALTH } from "../compliance/model";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import {
  Functions,
  type FunctionsOptions,
  functionJobDefinitions,
  type KioskFunctionResult,
  type KioskFunctionRun,
} from "../functions";
import { InMemoryJobQueue, JobCatalog } from "../jobs";
import { saveMaskingSettings } from "../masking";
import { NO_MASKING } from "../masking/model";
import { createFixtureRecordService, createFixtureTagService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { busyError } from "../records/heavy-reads";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { realObserver } from "../records/persistence/crash-probe/observers";
import { listMembers, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  type Kiosk,
  type KioskAction,
  type KioskDefinition,
  type KioskFunctionInfo,
  KioskRunner,
  type KioskRunView,
  KioskSetup,
  kioskStatus,
  loadKioskFunctions,
} from "./index";
import { act, decision, fixed, input, kiosk, loop, ref, screen } from "./testing";

let db: Database;
let repository: RecordStoreRepository;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
      writeObserver: realObserver,
    }),
  );
});
afterEach(() => forgetRecordStoresForTests());
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
});

const memberIds = (ctx: OrgContext) => async () =>
  (await listMembers(ctx)).map(({ userId }) => userId);
const system = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, listMemberIds: memberIds(ctx) });
const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    access: async () => getAccessSnapshot(ctx),
    listMemberIds: memberIds(ctx),
    uploadedFiles: (ids) => uploadedRecordFiles(ctx, ids),
    writeObserver: realObserver(ctx),
  });
const assertManager = async (ctx: OrgContext) => {
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
};
const jobQueue = new InMemoryJobQueue(new JobCatalog(functionJobDefinitions));
let fakeRunCode: FunctionsOptions["runCode"];
const functionsService = new Functions({
  records: (ctx) => records(ctx),
  jobQueue,
  runCode: (task) =>
    fakeRunCode
      ? fakeRunCode(task)
      : Promise.resolve({ ok: true, value: "ok", log: [], computeMs: 1 }),
});
let disabledFunctionIds = new Set<string>();
const functionsMap = async (ctx: OrgContext): Promise<ReadonlyMap<string, KioskFunctionInfo>> => {
  const all = await loadKioskFunctions(ctx);
  if (!disabledFunctionIds.size) return all;
  return new Map(
    [...all].map(([id, info]) => [
      id,
      disabledFunctionIds.has(id) ? { ...info, enabled: false } : info,
    ]),
  );
};
const setup = new KioskSetup({
  assertManager,
  records,
  blueprintUses: blueprintKioskUses,
  functions: functionsMap,
});
const webhook = vi.fn(async () => ({ status: 200 }));
let clock: (() => Date) | undefined;
let refuseLists = false;
const runner: KioskRunner = new KioskRunner({
  assertManager,
  records: (ctx) => {
    const service = records(ctx);
    return refuseLists ? { ...service, readAll: () => Promise.reject(busyError()) } : service;
  },
  tags: (ctx) => createFixtureTagService(ctx, { access: async () => getAccessSnapshot(ctx) }),
  people: async (ctx) =>
    new Map((await listMembers(ctx)).map(({ userId, name, email }) => [userId, { name, email }])),
  webhook,
  kioskFiles: uploadedKioskFiles,
  functions: {
    get: async (ctx, id) => (await functionsMap(ctx)).get(id) ?? null,
    list: functionsMap,
    run: (ctx: OrgContext, call: KioskFunctionRun): Promise<KioskFunctionResult> =>
      functionsService.runForKiosk(ctx, call),
  },
  askedByBlueprint: (ctx, record, id) => blueprints.asksForKiosk(ctx, record, id),
  now: () => clock?.() ?? new Date(),
});
const blueprints: BlueprintRunner = new BlueprintRunner({
  system,
  records: (ctx, { access, transition } = {}) =>
    createFixtureRecordService(ctx, {
      access: async () => access ?? getAccessSnapshot(ctx),
      listMemberIds: memberIds(ctx),
      writeObserver: realObserver(ctx),
      ...(transition ? { transition } : {}),
    }),
  kiosks: (ctx, ids, record, since) => runner.finished(ctx, ids, record, since),
});

let ctx: OrgContext;
let member: OrgContext;
let standard: string;
beforeEach(async () => {
  clock = undefined;
  fakeRunCode = undefined;
  disabledFunctionIds = new Set();
  webhook.mockClear();
  ({ ctx } = await createTestOrganization());
  member = (await addAccessTestMember(ctx)).ctx;
  standard = (await profileChoices(ctx)).find(({ kind }) => kind === "standard")?.id as string;
});

async function published(
  definition: KioskDefinition,
  module: "Leads" | null = null,
  name = "Kiosk",
): Promise<Kiosk> {
  const made = await setup.create(ctx, {
    name,
    apiName: name.replaceAll(" ", "_"),
    description: "",
    module: module as never,
  });
  return setup.publish(ctx, made.id, made.revision, {
    head: { name, description: "" },
    definition,
  });
}
/** Publishes, gives it a place and opens it there. */
async function open(
  definition: KioskDefinition,
  {
    module = null,
    recordId,
    as = ctx,
  }: { module?: "Leads" | null; recordId?: string; as?: OrgContext } = {},
) {
  const { id } = await published(definition, module, `Kiosk ${randomUUID().slice(0, 8)}`);
  const place = await setup.place(ctx, id, {
    kind: module ? "record" : "home",
    title: "Open me",
    profileIds: [standard],
  });
  const started = await runner.start(as, {
    from: { kind: "place", id: place.id },
    record: module && recordId ? { module, recordId } : null,
  });
  if (!("run" in started)) throw new Error("An earlier run is open.");
  return { id, place, run: started.run };
}
const lead = (Owner = ctx.userId, rest: Record<string, unknown> = {}) =>
  system(ctx).create("Leads", { Last_Name: "Kaya", Company: "Kaya Ltd", Owner, ...rest } as never);
const count = async (module: "Leads" | "Contacts" | "Tasks" | "Notes") =>
  (await system(ctx).readAll(module, { fields: [] })).length;
const contact = (last = "Demir"): KioskAction => ({
  kind: "create",
  module: "Contacts",
  fields: [{ field: "Last_Name", value: fixed(last) }],
  parent: null,
});
const go = (run: KioskRunView, values = {}, chosen = {}, as = ctx) =>
  runner.answer(as, run.id, { step: run.step, button: "go", values, chosen });
const states = (run: KioskRunView) => run.log.map(({ state }) => state);

describe("setup", () => {
  const twoScreens = kiosk(screen("s1", "s2"), screen("s2", null));

  it("keeps a draft beside the published version, and one editor from undoing another", async () => {
    const made = await setup.create(ctx, {
      name: "Visit",
      apiName: "Visit",
      description: "d",
      module: null,
    });
    expect(kioskStatus(made)).toBe("draft");
    await expect(setup.setEnabled(ctx, made.id, true)).rejects.toBeInstanceOf(ConflictError);
    const head = { name: "Visit", description: "d" };
    const live = await setup.publish(ctx, made.id, 1, { head, definition: twoScreens });
    expect(live).toMatchObject({ enabled: true, version: 1, draft: null });
    const draft = await setup.saveDraft(ctx, made.id, live.revision, { head, definition: kiosk() });
    expect(draft.published).toEqual(live.published);
    await expect(
      setup.saveDraft(ctx, made.id, live.revision, { head, definition: twoScreens }),
    ).rejects.toBeInstanceOf(ConflictError);
    // Something unfinished cannot be published over it.
    await expect(
      setup.publish(ctx, made.id, draft.revision, { head, definition: kiosk() }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await setup.discardDraft(ctx, made.id, draft.revision)).draft).toBeNull();
  });

  it("keeps names and API names apart and copies as a draft", async () => {
    const source = await published(twoScreens, null, "Visit");
    await expect(
      setup.create(ctx, { name: "VISIT", apiName: "Other", description: "", module: null }),
    ).rejects.toMatchObject({ fieldErrors: { name: expect.anything() } });
    await expect(
      setup.create(ctx, { name: "Other", apiName: "visit", description: "", module: null }),
    ).rejects.toMatchObject({ fieldErrors: { apiName: expect.anything() } });
    const copies = [
      await setup.copy(ctx, source.id, "Visit copy"),
      await setup.copy(ctx, source.id, "Visit copy"),
    ];
    expect(copies.map(({ name, apiName }) => [name, apiName])).toEqual([
      ["Visit copy", "Visit_copy"],
      ["Visit copy 2", "Visit_copy_2"],
    ]);
    expect(copies[0]).toMatchObject({ published: null, enabled: false, draft: twoScreens });
  });

  it("is switched off and deleted only while nothing opens it", async () => {
    const { id } = await published(twoScreens);
    const place = await setup.place(ctx, id, { kind: "home", title: "Start", profileIds: [] });
    expect((await setup.list(ctx))[0]?.uses).toEqual([{ kind: "home", title: "Start" }]);
    await expect(setup.setEnabled(ctx, id, false)).rejects.toThrow(/Start/);
    await expect(setup.remove(ctx, id)).rejects.toThrow(/Start/);
    await setup.removePlace(ctx, id, place.id);
    await setup.setEnabled(ctx, id, false);
    await expect(
      setup.place(ctx, id, { kind: "home", title: "Start", profileIds: [] }),
    ).rejects.toBeInstanceOf(ConflictError);
    await setup.remove(ctx, id);
    expect(await setup.list(ctx)).toEqual([]);
  });

  it("belongs to managers of one organization", async () => {
    const { id } = await published(twoScreens);
    const { ctx: other } = await createTestOrganization();
    await expect(setup.get(other, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setup.list(member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runner.start(member, { from: { kind: "test", kiosk: id } }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(runner.start(other, { from: { kind: "test", kiosk: id } })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("ties a custom button to a kiosk", async () => {
    const { id } = await published(twoScreens);
    await setup.placeButton(ctx, id, { id: "button-1", title: "My button" });
    await expect(setup.remove(ctx, id)).rejects.toThrow(/My button/);
    expect(await runner.startFromButton(member, "button-1", null)).toHaveProperty("run.page.title");
    await setup.removeButton(ctx, "button-1");
    await expect(runner.startFromButton(member, "button-1", null)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await setup.remove(ctx, id);
  });
});

describe("a run", () => {
  it("goes through screens, decisions and actions", async () => {
    const { id: recordId } = await lead();
    const { run } = await open(
      kiosk(
        screen("s1", "d1", [
          { kind: "text", id: "t1", text: "Hello ${user.name}, call ${current.Last_Name}" },
          input("i1", { required: true }),
          input("n1", { type: "integer" }),
        ]),
        decision(
          "d1",
          [{ field: "input.n1", comparator: "greater_than", value: 5, next: "a1" }],
          "s2",
        ),
        act(
          "a1",
          {
            kind: "update",
            target: "current",
            fields: [
              { field: "Company", value: fixed("${input.i1} (${input.n1})") },
              { field: "No_of_Employees", value: ref("input.n1") },
            ],
          },
          "a2",
        ),
        act("a2", contact("${current.Company}"), "s2"),
        screen("s2", null, [{ kind: "details", id: "x1", of: "current", fields: ["Company"] }]),
      ),
      { module: "Leads", recordId },
    );
    expect(run).toMatchObject({ status: "waiting", step: 1, page: { title: "Screen s1" } });
    const items = run.page?.kind === "screen" ? run.page.items : [];
    expect(items[0]).toMatchObject({ kind: "text", text: expect.stringMatching(/, call Kaya$/) });
    const next = await go(run, { i1: "Acme", n1: 9 });
    expect(next).toMatchObject({ status: "waiting", page: { title: "Screen s2" } });
    expect(states(next)).toEqual(["done", "done"]);
    expect(next.page?.kind === "screen" && next.page.items[0]).toMatchObject({
      fields: [{ value: "Acme (9)" }],
    });
    expect((await system(ctx).get("Leads", recordId)).fields).toMatchObject({
      Company: "Acme (9)",
      No_of_Employees: 9,
    });
    const [made] = await system(ctx).readAll("Contacts", { fields: ["Last_Name"] });
    expect(made?.fields.Last_Name).toBe("Acme (9)");
    expect(await go(next)).toMatchObject({ status: "finished", page: null });
  });

  it("keeps the page open and says what is wrong in it", async () => {
    const { run } = await open(
      kiosk(
        screen("s1", "a1", [
          input("i1", { required: true }),
          input("m1", { type: "email" }),
          input("p1", { type: "picklist", options: ["A", "B"] }),
          input("r1", { readOnly: true, value: fixed("mine") }),
          input("u1", { type: "ownerlookup" }),
        ]),
        act("a1", contact("${input.r1}")),
      ),
    );
    await expect(go(run, { m1: "nonsense", p1: "C", u1: "nobody" })).rejects.toMatchObject({
      fieldErrors: {
        i1: expect.anything(),
        m1: expect.anything(),
        p1: expect.anything(),
        u1: expect.anything(),
      },
    });
    expect(await runner.view(ctx, run.id)).toMatchObject({ status: "waiting", step: run.step });
    // What a page says about a read-only field counts for nothing.
    await go(run, { i1: "x", r1: "forged" });
    const [made] = await system(ctx).readAll("Contacts", { fields: ["Last_Name"] });
    expect(made?.fields.Last_Name).toBe("mine");
  });

  it("cannot be skipped ahead, and a double click does one action", async () => {
    const { run } = await open(
      kiosk(
        screen("s1", "a1"),
        act("a1", contact(), "s2"),
        screen("s2", "a2"),
        act("a2", contact()),
      ),
    );
    const other = await runner.answer(ctx, run.id, { step: run.step + 1, button: "go" });
    expect(other).toMatchObject({ step: run.step, page: { title: "Screen s1" } });
    await expect(
      runner.answer(ctx, run.id, { step: run.step, button: "gone" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await Promise.all([go(run), go(run), go(run)]);
    expect(await count("Contacts")).toBe(1);
    await go(run);
    expect(await count("Contacts")).toBe(1);
    expect(await runner.view(ctx, run.id)).toMatchObject({ page: { title: "Screen s2" } });
    // Nobody else reaches the run by its address.
    await expect(runner.view(member, run.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(go(run, {}, {}, member)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("works with the rights of the person and skips what they may not create", async () => {
    const { id: hidden } = await lead();
    const action = act("a1", { kind: "add_tags", target: "current", tags: ["x"] });
    await expect(
      open(kiosk(screen("s1", "a1"), action), { module: "Leads", recordId: hidden, as: member }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const { id: own } = await lead(member.userId);
    const { run } = await open(kiosk(screen("s1", "a1"), action), {
      module: "Leads",
      recordId: own,
      as: member,
    });
    expect(await go(run, {}, {}, member)).toMatchObject({ status: "finished" });
  });

  it("offers a kiosk only to the profiles of its place", async () => {
    const { id } = await published(kiosk(screen("s1", null)));
    const place = await setup.place(ctx, id, { kind: "home", title: "Start", profileIds: [] });
    expect(await runner.offered(member, { kind: "home" })).toEqual([]);
    await expect(
      runner.start(member, { from: { kind: "place", id: place.id } }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await setup.place(ctx, id, { kind: "home", title: "Start", profileIds: [standard] });
    expect(await runner.offered(member, { kind: "home" })).toMatchObject([{ title: "Start" }]);
    const started = await runner.start(member, { from: { kind: "place", id: place.id } });
    const run = "run" in started ? started.run : null;
    // Taken away while the page is open: it does not go on.
    await setup.place(ctx, id, { kind: "home", title: "Start", profileIds: [] });
    await expect(go(run as KioskRunView, {}, {}, member)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lists records, takes only listed ones and changes them together", async () => {
    const [a, b, c] = [
      await lead(ctx.userId, { City: "Ankara" }),
      await lead(ctx.userId, { City: "Ankara" }),
      await lead(ctx.userId, { City: "Bursa" }),
    ];
    const { run } = await open(
      kiosk(
        screen("s1", "s2", [input("c1")]),
        screen("s2", "a1", [
          {
            kind: "records",
            id: "r1",
            label: "Leads",
            module: "Leads",
            criteria: {
              pattern: "1",
              rows: [{ field: "City", comparator: "equal", value: "${input.c1}" }],
            } as never,
            columns: ["Last_Name", "City"],
            choose: "many",
            required: true,
          },
        ]),
        act("a1", {
          kind: "update",
          target: "records.r1",
          fields: [{ field: "Company", value: fixed("Chosen") }],
        }),
      ),
    );
    const list = await go(run, { c1: "Ankara" });
    const [item] = list.page?.kind === "screen" ? list.page.items : [];
    expect(item?.kind === "records" && item.rows.map(({ id }) => id).sort()).toEqual(
      [a.id, b.id].sort(),
    );
    await expect(go(list, {}, { r1: [c.id] })).rejects.toBeInstanceOf(ValidationError);
    await expect(go(list)).rejects.toBeInstanceOf(ValidationError);
    expect(await go(list, {}, { r1: [a.id, b.id] })).toMatchObject({ status: "finished" });
    const companies = await system(ctx).readAll("Leads", { fields: ["Company"] });
    expect(companies.filter(({ fields }) => fields.Company === "Chosen")).toHaveLength(2);
  });

  it("keeps the page open when the server is too busy to look the list up", async () => {
    const { id } = await lead();
    const { run } = await open(
      kiosk(
        screen("s1", null, [
          {
            ...{ kind: "records", id: "r1", label: "Leads", module: "Leads", criteria: null },
            ...{ columns: ["Last_Name"], choose: "many", required: true },
          },
        ]),
      ),
    );
    refuseLists = true;
    try {
      await expect(go(run, {}, { r1: [id] })).rejects.toMatchObject({ code: "busy" });
    } finally {
      refuseLists = false;
    }
    expect(await go(run, {}, { r1: [id] })).toMatchObject({ status: "finished" });
  });

  it("changes all chosen records or none", async () => {
    const [a, b] = [await lead(), await lead()];
    const { run } = await open(
      kiosk(
        screen("s1", "s2", [
          {
            kind: "records",
            id: "r1",
            label: "Leads",
            module: "Leads",
            criteria: null,
            columns: ["Last_Name"],
            choose: "many",
            required: true,
          },
        ]),
        screen("s2", "a1"),
        act("a1", {
          kind: "update",
          target: "records.r1",
          fields: [{ field: "Company", value: fixed("Changed") }],
        }),
      ),
    );
    const next = await go(run, {}, { r1: [a.id, b.id] });
    await system(ctx).delete("Leads", [b.id]);
    const end = await go(next);
    expect(end).toMatchObject({ status: "stopped", failure: { code: "not_found" } });
    expect(states(end)).toEqual(["failed"]);
    expect((await system(ctx).get("Leads", a.id)).fields.Company).toBe("Kaya Ltd");
  });
});

describe("loops", () => {
  it("repeats a screen for every record", async () => {
    await lead(ctx.userId, { Last_Name: "One" });
    await lead(ctx.userId, { Last_Name: "Two" });
    let { run } = await open(
      kiosk(
        screen("s1", "l1", [
          {
            kind: "records",
            id: "r1",
            label: "Leads",
            module: "Leads",
            criteria: null,
            columns: ["Last_Name"],
            choose: "none",
            required: false,
          },
        ]),
        loop("l1", { kind: "records", item: "r1" }, "s2", "a2"),
        screen("s2", "a1", [
          { kind: "text", id: "t1", text: "${loop.l1.round} ${loop.l1.Last_Name}" },
          input("i1"),
        ]),
        act("a1", { kind: "note", target: "loop.l1", title: "", text: "${input.i1}" }, "l1"),
        act("a2", contact()),
      ),
    );
    run = await go(run);
    const texts: string[] = [];
    while (run.status === "waiting") {
      const [first, second] = run.page?.kind === "screen" ? run.page.items : [];
      texts.push(first?.kind === "text" ? first.text : "");
      // What was typed in one round is not in the next one.
      expect(second?.kind === "input" && second.value).toBeNull();
      expect(run.round).toEqual({ number: texts.length, total: 2 });
      run = await go(run, { i1: "note" });
    }
    expect(texts.sort()).toEqual([
      expect.stringMatching(/One|Two/),
      expect.stringMatching(/One|Two/),
    ]);
    expect(run.status).toBe("finished");
    expect(await count("Notes")).toBe(2);
    expect(await count("Contacts")).toBe(1);
  });

  it("always ends: a hundred rounds are the most", async () => {
    const link = { kind: "open_link", label: "x", url: "https://site.example.test/" } as const;
    const { run } = await open(
      kiosk(
        screen("s1", "l1"),
        loop("l1", { kind: "fixed", count: 20 }, "l2"),
        loop("l2", { kind: "fixed", count: 20 }, "a1", "l1"),
        act("a1", link, "l2"),
      ),
    );
    const end = await go(run);
    expect(end).toMatchObject({ status: "stopped", failure: { key: "kioskRounds" } });
    expect(end.log.length).toBeLessThanOrEqual(100);
  });
});

describe("failures", () => {
  const off: Extract<KioskAction, { kind: "webhook" }> = {
    kind: "webhook",
    method: "POST",
    url: "https://site.example.test/hook",
    values: ["input.i1"],
  };

  it("stops with what was already done, or follows the failure line", async () => {
    const { run } = await open(
      kiosk(
        screen("s1", "a1", [input("i1")]),
        act("a1", contact(), "a2"),
        act("a2", off, "a3"),
        act("a3", contact()),
      ),
    );
    const end = await go(run, { i1: "x" });
    expect(end).toMatchObject({ status: "stopped", failure: { key: "kioskWebhookOff" } });
    expect(states(end)).toEqual(["done", "failed"]);
    const led = await open(
      kiosk(
        screen("s1", "a1", [input("i1")]),
        act("a1", off, "a2", { next: "s2" }),
        act("a2", contact()),
        screen("s2", null),
      ),
    );
    expect(await go(led.run, { i1: "x" })).toMatchObject({
      status: "waiting",
      page: { title: "Screen s2" },
      log: [{ state: "failed", failure: { key: "kioskWebhookOff" } }],
    });
    expect(webhook).not.toHaveBeenCalled();
  });

  it("calls a webhook once an administrator allows it", async () => {
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO automation_settings (organization_id, webhooks_enabled, updated_by)
        VALUES (${ctx.orgId}, true, ${ctx.userId})`),
    );
    const { run } = await open(kiosk(screen("s1", "a1", [input("i1")]), act("a1", off)));
    expect(await go(run, { i1: "x" })).toMatchObject({ status: "finished" });
    expect(webhook).toHaveBeenCalledExactlyOnceWith({
      method: "POST",
      url: off.url,
      payload: expect.objectContaining({ "input.i1": "x" }),
    });
  });

  it("sends no health data and nothing of a locked record", async () => {
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO automation_settings (organization_id, webhooks_enabled, updated_by)
        VALUES (${ctx.orgId}, true, ${ctx.userId})`),
    );
    await addTestFields(ctx, "Leads", [
      { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
    ]);
    const { id: recordId } = await lead(ctx.userId, { Pulse: 61_006_100 });
    const values = ["current.Company", "current.Pulse"];
    const send = async (tail: KioskAction = { ...off, values }) =>
      go(
        (
          await open(kiosk(screen("s1", "a1"), act("a1", tail)), {
            module: "Leads",
            recordId,
          })
        ).run,
      );
    const sent = () => (webhook.mock.lastCall as unknown as [{ payload: unknown }])[0].payload;
    expect(await send()).toMatchObject({ status: "finished" });
    expect(sent()).toMatchObject({ "current.Company": "Kaya Ltd", "current.Pulse": 61_006_100 });

    const { revision: _, ...none } = NO_HEALTH;
    await saveHealthSettings(ctx, { ...none, enabled: true, thirdParty: true }, 0);
    await send();
    const address = "https://site.example.test/?p=${current.Pulse}";
    const linked = await send({ kind: "open_link", label: "x", url: address });
    expect(JSON.stringify([webhook.mock.calls.slice(1), linked])).not.toContain("61006100");

    const { revision, ...compliance } = await complianceSettings(ctx);
    await saveComplianceSettings(
      ctx,
      { ...compliance, enabled: true, modules: ["Leads"] },
      revision,
    );
    await setStopped(ctx, "Leads", recordId, true);
    webhook.mockClear();
    await send({ ...off, values: ["current.Company"] });
    expect(JSON.stringify(webhook.mock.calls)).not.toContain("Kaya");
  });

  it("says which field is gone", async () => {
    const { id: recordId } = await lead();
    const { run, id } = await open(
      kiosk(
        screen("s1", "a1"),
        act("a1", {
          kind: "update",
          target: "current",
          fields: [{ field: "Company", value: fixed("x") }],
        }),
      ),
      { module: "Leads", recordId },
    );
    // As if the field had been deleted after the kiosk was opened.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE kiosk_runs
        SET definition = replace(definition::text, '"Company"', '"Was_Here"')::jsonb
        WHERE organization_id = ${ctx.orgId} AND kiosk_id = ${id}`),
    );
    expect(await go(run)).toMatchObject({
      status: "stopped",
      failure: { key: "kioskFieldGone", values: { element: "Action a1", field: "Was_Here" } },
    });
  });

  it("survives a restart, and never repeats an action that was cut off", async () => {
    const { run, id } = await open(kiosk(screen("s1", "a1"), act("a1", contact())));
    forgetRecordStoresForTests();
    expect(await runner.view(ctx, run.id)).toMatchObject({ page: { title: "Screen s1" } });
    // As the run is stored while its action is under way.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE kiosk_runs SET status = 'running', claimed_at = now()
        WHERE organization_id = ${ctx.orgId} AND kiosk_id = ${id}`),
    );
    expect(await runner.view(ctx, run.id)).toMatchObject({ status: "running", page: null });
    clock = () => new Date(Date.now() + 5 * 60_000);
    expect(await go(run)).toMatchObject({
      status: "stopped",
      failure: { key: "kioskInterrupted" },
    });
    expect(await count("Contacts")).toBe(0);
  });

  it("offers an unfinished run again", async () => {
    const { run, place } = await open(kiosk(screen("s1", "s2"), screen("s2", null)));
    await go(run);
    const from = { kind: "place", id: place.id } as const;
    expect(await runner.start(ctx, { from })).toEqual({
      unfinished: { id: run.id, startedAt: expect.any(String) },
    });
    const again = await runner.start(ctx, { from, fresh: true });
    expect("run" in again && again.run.page).toMatchObject({ title: "Screen s1" });
    expect(await runner.view(ctx, run.id)).toMatchObject({ status: "left" });
  });
});

it("lets a person fill in a short form", async () => {
  const { run } = await open(
    kiosk(
      screen("s1", "a1"),
      act(
        "a1",
        {
          kind: "form",
          module: "Contacts",
          fields: [{ field: "Description", value: fixed("From a kiosk") }],
        },
        "a2",
      ),
      act("a2", { kind: "open_record", target: "created.a1" }),
    ),
  );
  const form = await go(run);
  expect(form.page).toMatchObject({ kind: "form", module: "Contacts" });
  await expect(runner.answer(ctx, form.id, { step: form.step, values: {} })).rejects.toBeInstanceOf(
    ValidationError,
  );
  await expect(
    runner.answer(ctx, form.id, { step: form.step, values: { Last_Name: "x", Created_By: "y" } }),
  ).rejects.toBeInstanceOf(ValidationError);
  const end = await runner.answer(ctx, form.id, {
    step: form.step,
    values: { Last_Name: "Demir" },
  });
  expect(end).toMatchObject({
    status: "finished",
    links: [{ kind: "record", module: "Contacts" }],
  });
  const [made] = await system(ctx).readAll("Contacts", { fields: ["Last_Name", "Description"] });
  expect(made?.fields).toMatchObject({ Last_Name: "Demir", Description: "From a kiosk" });
});

it("tries the draft with real actions, on a chosen record", async () => {
  const { id: recordId } = await lead();
  const made = await setup.create(ctx, {
    name: "Trial",
    apiName: "Trial",
    description: "",
    module: "Leads",
  });
  const from = { kind: "test", kiosk: made.id } as const;
  await expect(runner.start(ctx, { from })).rejects.toBeInstanceOf(ValidationError);
  await setup.saveDraft(ctx, made.id, made.revision, {
    head: { name: "Trial", description: "" },
    definition: kiosk(act("a1", { kind: "add_tags", target: "current", tags: ["tried"] })),
  });
  await expect(runner.start(ctx, { from })).rejects.toMatchObject({
    fieldErrors: { record: expect.anything() },
  });
  const started = await runner.start(ctx, { from, record: { module: "Leads", recordId } });
  expect(started).toMatchObject({ run: { test: true, status: "finished" } });
  expect(JSON.stringify((await system(ctx).get("Leads", recordId)).fields.Tag)).toContain("tried");
});

it("must be finished before the blueprint transition that asks for it", async () => {
  const { id } = await published(kiosk(screen("s1", null)));
  const definition = testDefinition([
    testTransition("call", [""], "Contacted", {
      during: [{ kind: "kiosk", id: "k", kiosk: id, required: true }],
    }),
  ]);
  const process = testSetup();
  await expect(publishTestBlueprint(process, ctx, definition)).rejects.toMatchObject({
    fieldErrors: { "transitions.0.during.0": ["kiosk"] },
  });
  Object.assign((process as unknown as { options: object }).options, {
    kiosks: async () => [{ id, module: null }],
  });
  await publishTestBlueprint(process, ctx, definition, "Second");
  await expect(setup.remove(ctx, id)).rejects.toThrow(/Second: call/);
  const { id: recordId } = await system(ctx).create("Leads", {
    Last_Name: "Kaya",
    Company: "Kaya Ltd",
    Owner: ctx.userId,
  });
  const record = { module: "Leads", recordId };
  const status = await blueprints.status(ctx, "Leads", recordId);
  expect(status?.transitions[0]?.form).toMatchObject([{ name: "Kiosk", finished: false }]);
  const take = () =>
    blueprints.take(ctx, {
      ...record,
      blueprintId: status?.blueprintId ?? "",
      version: status?.version ?? 0,
      from: "",
      transitionId: "call",
    });
  await expect(take()).rejects.toMatchObject({ fieldErrors: { "during.k": expect.anything() } });
  await expect(
    runner.start(member, { from: { kind: "blueprint", kiosk: id }, record }),
  ).rejects.toBeInstanceOf(NotFoundError);
  const started = await runner.start(ctx, { from: { kind: "blueprint", kiosk: id }, record });
  if (!("run" in started)) throw new Error("not started");
  await expect(take()).rejects.toBeInstanceOf(ValidationError);
  await go(started.run);
  await take();
  expect((await system(ctx).get("Leads", recordId)).fields.Lead_Status).toBe("Contacted");
});

it("shows a masked value as its mask also to people who may see it, and still copies it", async () => {
  const { revision, ...none } = NO_MASKING;
  const profiles = (await profileChoices(ctx)).map(({ id }) => id);
  const rule = { style: "full" as const, count: null, profiles };
  await saveMaskingSettings(
    ctx,
    { ...none, enabled: true, fields: { Leads: { Skype_ID: rule }, Contacts: { Skype_ID: rule } } },
    revision,
  );
  const { id } = await lead(ctx.userId, { Skype_ID: "gizli-faks" });
  const copy: KioskAction = {
    kind: "create",
    module: "Contacts",
    fields: [
      { field: "Last_Name", value: fixed("Kopya") },
      { field: "Skype_ID", value: ref("current.Skype_ID") },
    ],
    parent: null,
  };
  const list = {
    ...{
      kind: "records" as const,
      id: "r1",
      label: "Leads",
      module: "Leads",
      columns: ["Skype_ID"],
    },
    ...{ criteria: null, choose: "none" as const, required: false },
  };
  const { run } = await open(
    kiosk(
      act("a1", copy, "s1"),
      screen("s1", null, [
        { kind: "text", id: "t1", text: "Skype_ID: ${current.Skype_ID}" },
        { kind: "details", id: "x1", of: "current", fields: ["Skype_ID"] },
        list as never,
      ]),
    ),
    { module: "Leads", recordId: id },
  );
  const page = JSON.stringify(run);
  expect(page).toContain("Skype_ID: ********");
  expect(page).not.toContain("gizli-faks");
  const made = await system(ctx).readAll("Contacts", { fields: ["Skype_ID"] });
  expect(made.map(({ fields }) => fields.Skype_ID)).toEqual(["gizli-faks"]);
});

describe("file inputs", () => {
  let dir: string;
  let blobs: LocalDiskBlobStore;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "kiosk-files-"));
    blobs = new LocalDiskBlobStore(dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const upload = (who: OrgContext, name: string, body: string, type: string, kioskRunId?: string) =>
    uploadRecordFile(
      who,
      blobs,
      {
        fileName: name,
        mediaType: type,
        expectedBytes: Buffer.byteLength(body),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          },
        }),
      },
      false,
      kioskRunId ? { kioskRunId } : undefined,
    );

  it("uploads for the run, shows on a later screen, writes to matching fields, rejects foreign ids and cleans up unused files", async () => {
    await addTestFields(ctx, "Leads", [
      {
        ...fieldBase,
        massUpdate: false,
        acceptsJsonArray: true,
        apiName: "Brochure",
        label: "Brochure",
        dataType: "fileupload",
        upload: { maxFiles: 2 },
      },
    ]);
    await addTestFields(ctx, "Contacts", [
      {
        ...fieldBase,
        massUpdate: false,
        acceptsJsonArray: true,
        apiName: "Resume",
        label: "Resume",
        dataType: "fileupload",
        upload: { maxFiles: 3 },
      },
    ]);
    const { id: recordId } = await lead();
    const { run } = await open(
      kiosk(
        screen("s1", "s2", [
          input("f1", {
            type: "file",
            required: true,
            bind: { module: "Leads", field: "Brochure" },
          }),
          input("unused", { type: "file" }),
        ]),
        screen("s2", "a1", [
          input("show", { type: "file", readOnly: true, value: ref("input.f1") }),
        ]),
        act(
          "a1",
          {
            kind: "update",
            target: "current",
            fields: [{ field: "Brochure", value: ref("input.f1") }],
          },
          "a2",
        ),
        act("a2", {
          kind: "create",
          module: "Contacts",
          fields: [
            { field: "Last_Name", value: fixed("Attached") },
            { field: "Resume", value: ref("input.f1") },
          ],
          parent: null,
        }),
      ),
      { module: "Leads", recordId },
    );

    // Foreign file uploaded by another user or outside this run is rejected on submit.
    const foreign = await upload(member, "other.txt", "foreign", "text/plain");
    const anotherRunFile = await upload(ctx, "wrong-run.txt", "other-run", "text/plain");
    await expect(go(run, { f1: [foreign] })).rejects.toMatchObject({
      fieldErrors: { f1: expect.anything() },
    });
    await expect(go(run, { f1: [anotherRunFile] })).rejects.toMatchObject({
      fieldErrors: { f1: expect.anything() },
    });

    const own = await upload(ctx, "offer.txt", "hello-kiosk", "text/plain", run.id);
    const leftBehind = await upload(ctx, "temp.txt", "unused-file", "text/plain", run.id);
    const second = await go(run, { f1: [own], unused: [leftBehind] });
    expect(second.page?.kind === "screen" && second.page.items[0]).toMatchObject({
      kind: "input",
      value: [expect.objectContaining({ id: own.id, name: "offer.txt" })],
    });
    expect(await runner.findRunFile(ctx, run.id, own.id)).toMatchObject({ id: own.id });

    // Double submit on second screen writes only once and creates one contact.
    await Promise.all([go(second), go(second)]);
    const end = await runner.view(ctx, run.id);
    expect(end.status).toBe("finished");
    const updatedLead = await system(ctx).get("Leads", recordId);
    expect(updatedLead.fields.Brochure).toMatchObject([{ id: own.id, name: "offer.txt" }]);
    const contacts = await system(ctx).readAll("Contacts", { fields: ["Last_Name", "Resume"] });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.fields.Resume).toMatchObject([{ id: own.id, name: "offer.txt" }]);

    // Existing clean-up removes the unused file once the run finished, while keeping the used one.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE record_files SET unused_since = now() - interval '2 days'
        WHERE organization_id = ${ctx.orgId}`),
    );
    await sweepRecordFiles(ctx, blobs, 24);
    const remaining = await withOrg(ctx, async (tx) =>
      (
        await tx.execute(sql`SELECT name FROM record_files WHERE organization_id = ${ctx.orgId}`)
      ).rows.map((r) => String(r.name)),
    );
    expect(remaining).toContain("offer.txt");
    expect(remaining).not.toContain("temp.txt");

    // A run that is removed later lets go of its files instead of blocking the removal.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM kiosk_runs WHERE organization_id = ${ctx.orgId}`),
    );
    const kept = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT kiosk_run_id FROM record_files
        WHERE organization_id = ${ctx.orgId} AND name = 'offer.txt'`),
    );
    expect(kept.rows).toEqual([{ kiosk_run_id: null }]);
  });
});

describe("function actions", () => {
  const makeFn = async (apiName: string, category: "standalone" | "button" = "standalone") => {
    const created = await functionsService.create(ctx, {
      name: apiName,
      apiName,
      description: "",
      category,
    });
    return functionsService.save(
      ctx,
      created.id,
      {
        code: "return prefix + ':' + company;",
        arguments: [
          { name: "prefix", type: "string", value: "def" },
          { name: "company", type: "string", value: null },
        ],
      },
      created.revision,
    );
  };

  it("runs with wait (using returned value), without wait, tracks where-used, and guards double submit", async () => {
    const fn = await makeFn("score_lead", "button");
    const { id: recordId } = await lead();
    let calls = 0;
    fakeRunCode = async (task) => {
      calls++;
      const [prefix, company] = task.values as [string, string];
      return { ok: true, value: `${prefix}-${company}`, log: [], computeMs: 4 };
    };
    const definition = kiosk(
      screen("s1", "a1", [input("p1")]),
      act(
        "a1",
        {
          kind: "function",
          functionId: fn.id,
          arguments: [
            { name: "prefix", from: { kind: "ref", ref: "input.p1" } },
            { name: "company", from: { kind: "ref", ref: "current.Company" } },
          ],
          wait: true,
        },
        "a2",
      ),
      act(
        "a2",
        {
          kind: "update",
          target: "current",
          fields: [{ field: "Description", value: ref("function.a1") }],
        },
        "a3",
      ),
      act("a3", { kind: "function", functionId: fn.id, arguments: [], wait: false }),
    );
    const { id: kioskId, run } = await open(definition, { module: "Leads", recordId });

    // Where-used lists the kiosk and blocks deleting the function.
    expect(await functionsService.uses(ctx, fn.id)).toEqual([
      expect.objectContaining({ kind: "kiosk", id: kioskId }),
    ]);
    await expect(functionsService.remove(ctx, fn.id)).rejects.toBeInstanceOf(ConflictError);

    // Double submit executes the waiting function once and enqueues the non-waiting one once.
    await Promise.all([go(run, { p1: "VIP" }), go(run, { p1: "VIP" })]);
    const end = await runner.view(ctx, run.id);
    expect(end.status).toBe("finished");
    expect(calls).toBe(1);
    expect((await system(ctx).get("Leads", recordId)).fields.Description).toBe("VIP-Kaya Ltd");

    const runs = await functionsService.runs(ctx, { functionId: fn.id });
    expect(runs.map((r) => [r.source, r.status]).sort()).toEqual([
      ["kiosk", "done"],
      ["kiosk", "queued"],
    ]);

    // Copying the kiosk preserves the function action.
    const copied = await setup.copy(ctx, kioskId, "Copy");
    expect(copied.draft).toEqual(definition);
  });

  it("reports a disabled function before publishing and takes the failure path on disabled or timed-out runs", async () => {
    const fn = await makeFn("slow_fn");
    const def = kiosk(
      screen("s1", "a1"),
      act("a1", { kind: "function", functionId: fn.id, arguments: [], wait: true }, "s2", {
        next: "fail",
      }),
      screen("s2", null),
      screen("fail", null),
    );
    const { run } = await open(def);

    // Disabled at validation time refuses publishing.
    disabledFunctionIds.add(fn.id);
    const made = await setup.create(ctx, {
      name: "Dis",
      apiName: "Dis",
      description: "",
      module: null,
    });
    await expect(
      setup.publish(ctx, made.id, made.revision, {
        head: { name: "Dis", description: "" },
        definition: def,
      }),
    ).rejects.toMatchObject({ fieldErrors: { "elements.a1": ["function_gone"] } });

    // Disabled at runtime takes the failure path.
    const onDisabled = await go(run);
    expect(onDisabled).toMatchObject({
      status: "waiting",
      page: { title: "Screen fail" },
      log: [{ state: "failed", failure: { key: "kioskFunctionGone" } }],
    });

    // Timeout (10s limit) takes the failure path with kioskFunctionTimeout.
    disabledFunctionIds.clear();
    fakeRunCode = async (task) => {
      expect(task.limits?.totalMs).toBe(10_000);
      return { ok: false, reason: "time_limit", log: [], computeMs: 5_000 };
    };
    const { run: run2 } = await open(def);
    const onTimeout = await go(run2);
    expect(onTimeout).toMatchObject({
      status: "waiting",
      page: { title: "Screen fail" },
      log: [{ state: "failed", failure: { key: "kioskFunctionTimeout" } }],
    });
  });
});

describe("convert actions", () => {
  it("converts a lead with a deal, exposes created contact/account/deal to later elements, and guards double submit", async () => {
    const { id: recordId } = await lead();
    const { run } = await open(
      kiosk(
        screen("s1", "c1"),
        act(
          "c1",
          {
            kind: "convert",
            target: "current",
            owner: ref("user.id"),
            deal: {
              module: "Deals",
              fields: {
                Deal_Name: fixed("Deal for ${current.Company}"),
                Closing_Date: { kind: "days", days: 10 },
                Stage: fixed("Qualification"),
              },
            },
          },
          "u1",
        ),
        act(
          "u1",
          {
            kind: "update",
            target: "created.c1_contact",
            fields: [{ field: "Description", value: fixed("From kiosk") }],
          },
          "o1",
        ),
        act("o1", { kind: "open_record", target: "created.c1_deal" }),
      ),
      { module: "Leads", recordId },
    );

    await Promise.all([go(run), go(run)]);
    const end = await runner.view(ctx, run.id);
    expect(end.status).toBe("finished");
    expect(end.links).toEqual([expect.objectContaining({ kind: "record", module: "Deals" })]);
    const convertedLead = await system(ctx).get("Leads", recordId);
    expect(convertedLead.fields.Converted__s).toBe(true);
    const contacts = await system(ctx).readAll("Contacts", {
      fields: ["Last_Name", "Description"],
    });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.fields.Description).toBe("From kiosk");
    const deals = await system(ctx).readAll("Deals", { fields: ["Deal_Name", "Stage"] });
    expect(deals).toHaveLength(1);
    expect(deals[0]?.fields).toMatchObject({
      Deal_Name: "Deal for Kaya Ltd",
      Stage: "Qualification",
    });
  });

  it("handles already converted leads, missing convert right, and ambiguous duplicates", async () => {
    // 1. Ambiguous duplicate accounts -> takes failure path with clear message.
    await system(ctx).create("Accounts", { Account_Name: "Dup Co", Owner: ctx.userId });
    await system(ctx).create("Accounts", { Account_Name: "Dup Co", Owner: ctx.userId });
    const dupLead = await lead(ctx.userId, { Company: "Dup Co" });
    const { run: dupRun } = await open(
      kiosk(
        screen("s1", "c1"),
        act("c1", { kind: "convert", target: "current", owner: null, deal: null }, null, {
          next: "fail",
        }),
        screen("fail", null),
      ),
      { module: "Leads", recordId: dupLead.id },
    );
    expect(await go(dupRun)).toMatchObject({
      status: "waiting",
      page: { title: "Screen fail" },
      log: [{ state: "failed", failure: { key: "kioskConvertChoice" } }],
    });

    // 2. Already converted lead: without failure path it skips with a message; with one it takes it.
    const doneLead = await lead(ctx.userId, { Company: "Unique Co" });
    await system(ctx).convertLead(doneLead.id, { contact: { create: {} } });
    const { run: skipRun } = await open(
      kiosk(
        screen("s1", "c1"),
        act("c1", { kind: "convert", target: "current", owner: null, deal: null }, "s2"),
        screen("s2", null),
      ),
      { module: "Leads", recordId: doneLead.id },
    );
    expect(await go(skipRun)).toMatchObject({
      status: "waiting",
      page: { title: "Screen s2" },
      log: [{ state: "skipped", failure: { key: "kioskLeadConverted" } }],
    });

    // 3. No right to convert: strip convert tool from Standard profile.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE access_profiles
        SET permissions = jsonb_set(permissions, '{tools,convert}', '[]'::jsonb)
        WHERE organization_id = ${ctx.orgId} AND id = ${standard}`),
    );
    await withOrg(ctx, (tx) =>
      tx.execute(
        sql`UPDATE access_versions SET version = version + 1 WHERE organization_id = ${ctx.orgId}`,
      ),
    );
    const ownLead = await lead(member.userId, { Company: "Member Co" });
    const { run: noRightSkip } = await open(
      kiosk(
        screen("s1", "c1"),
        act("c1", { kind: "convert", target: "current", owner: null, deal: null }, "s2"),
        screen("s2", null),
      ),
      { module: "Leads", recordId: ownLead.id, as: member },
    );
    expect(await go(noRightSkip, {}, {}, member)).toMatchObject({
      status: "waiting",
      page: { title: "Screen s2" },
      log: [{ state: "skipped", failure: { key: "kioskNoConvertRight" } }],
    });
    const { run: noRightFail } = await open(
      kiosk(
        screen("s1", "c1"),
        act("c1", { kind: "convert", target: "current", owner: null, deal: null }, null, {
          next: "fail",
        }),
        screen("fail", null),
      ),
      { module: "Leads", recordId: ownLead.id, as: member },
    );
    expect(await go(noRightFail, {}, {}, member)).toMatchObject({
      status: "waiting",
      page: { title: "Screen fail" },
      log: [{ state: "failed", failure: { key: "kioskNoConvertRight" } }],
    });
  });
});
