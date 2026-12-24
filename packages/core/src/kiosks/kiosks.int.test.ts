// biome-ignore-all lint/suspicious/noTemplateCurlyInString: references in kiosk texts look like this
import { randomUUID } from "node:crypto";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccessSnapshot, profileChoices } from "../access";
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
  KioskRunner,
  type KioskRunView,
  KioskSetup,
  kioskStatus,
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
    writeObserver: realObserver(ctx),
  });
const assertManager = async (ctx: OrgContext) => {
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
};
const setup = new KioskSetup({ assertManager, records, blueprintUses: blueprintKioskUses });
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
