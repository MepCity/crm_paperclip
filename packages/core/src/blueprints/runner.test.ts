import { beforeEach, describe, expect, it, vi } from "vitest";
import { standardPermissions } from "../access";
import type { AccessData, StoredFieldAccess } from "../access/types";
import type { CustomizationCommand } from "../customization/commands";
import { CustomizationService } from "../customization/service";
import { RecordLockedForApprovalError } from "../errors";
import { NO_MASKING } from "../masking/model";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import { ScoringService } from "../records/fixture/scoring-service";
import type { RecordWriteEvent, RecordWriteObserver } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import type { BlueprintTransition } from "./model";
import { performerOf } from "./people";
import { BlueprintRunner, type TransitionRecordsOptions } from "./runner";
import {
  publishTestBlueprint,
  testDefinition,
  testOrg,
  testRecords,
  testSetup,
  testTransition,
} from "./testing";

let time = new Date("2026-12-01T09:00:00.000Z");
const now = () => time;
const setup = testSetup(now);
let admin: OrgContext;
let hidden: Record<string, StoredFieldAccess> = {};
let masking: AccessData["masking"];
let events: RecordWriteEvent[] = [];
let editable: RecordWriteObserver["assertEditable"] = async () => {};

/** boss > rep; other stands beside them. Leads are private. */
const access = (userId: string): AccessData => ({
  orgId: admin.orgId,
  userId,
  version: 1,
  profile: {
    id: "p",
    kind: userId === "admin" ? "administrator" : "standard",
    permissions: standardPermissions(),
  },
  fieldRows: Object.entries(hidden).map(([field, mode]) => ({
    module: "Leads",
    field,
    access: mode,
  })),
  roles: [
    { id: "top", name: "Top", parentRoleId: null, shareWithPeers: false },
    { id: "bottom", name: "Bottom", parentRoleId: "top", shareWithPeers: false },
    { id: "side", name: "Side", parentRoleId: null, shareWithPeers: false },
  ],
  members: [
    { userId: "admin", roleId: "top", profileId: "p" },
    { userId: "boss", roleId: "top", profileId: "p" },
    { userId: "rep", roleId: "bottom", profileId: "p" },
    { userId: "other", roleId: "side", profileId: "p" },
  ],
  groupMembers: [],
  defaults: [{ module: "Leads", level: "private" }],
  rules: [],
  masking,
});
const as = (userId: string): OrgContext => ({
  ...admin,
  userId,
  role: userId === "admin" ? "admin" : "member",
});
const people = async () => ["admin", "boss", "rep", "other"];
const system = (ctx: OrgContext) => testRecords(ctx, { now, listMemberIds: people });
const records = (ctx: OrgContext, options: TransitionRecordsOptions = {}) =>
  testRecords(ctx, {
    now,
    system: false,
    listMemberIds: people,
    access: async () => options.access ?? performerOf(access(ctx.userId)).snapshot,
    ...(options.transition ? { transition: options.transition } : {}),
    writeObserver: {
      assertEditable: (input) => editable(input),
      afterWrite: async (event) => {
        events.push(event);
      },
    },
  });
const runner = new BlueprintRunner({
  now,
  performer: async (ctx) => performerOf(access(ctx.userId)),
  system,
  records,
});

const lead = (fields: Record<string, string> = {}) =>
  system(as("rep")).create("Leads", {
    Last_Name: "Kaya",
    Company: "Kaya Ltd",
    Owner: "rep",
    ...fields,
  });
const stored = async (id: string) => (await system(admin).get("Leads", id)).fields;
const start = (transitions?: BlueprintTransition[], rest = {}) =>
  publishTestBlueprint(setup, admin, testDefinition(transitions, rest));
async function form(userId: string, recordId: string, transitionId: string, more = {}) {
  const status = await runner.status(as(userId), "Leads", recordId);
  if (!status) throw new Error("The record is in no process.");
  return {
    module: "Leads",
    recordId,
    blueprintId: status.blueprintId,
    version: status.version,
    from: status.state.value,
    transitionId,
    ...more,
  };
}
const take = async (userId: string, recordId: string, transitionId: string, more = {}) =>
  runner.take(as(userId), await form(userId, recordId, transitionId, more));

beforeEach(() => {
  admin = testOrg("admin");
  hidden = {};
  masking = undefined;
  events = [];
  editable = async () => {};
  time = new Date("2026-12-01T09:00:00.000Z");
});

describe("entering a process by the score", () => {
  it("waits for the next save after a scoring rule was run on existing records", async () => {
    const { id } = await lead();
    const scoring = new ScoringService(admin);
    const criteria = (field: string, comparator: string, value: unknown) => ({
      rows: [{ field, comparator, value }],
      pattern: "1",
    });
    const rule = await scoring.save({
      ...{ name: "Fit", description: "", module: "Leads", active: true, signalRules: [] },
      fieldRules: [{ id: "a", criteria: criteria("Company", "contains", "Kaya"), points: 20 }],
    });
    await start(undefined, { criteria: criteria("Score", "greater_than", 10) });
    await scoring.run(rule.id);
    await vi.waitFor(async () => expect((await stored(id)).Score).toBe(20));
    expect(await runner.status(as("rep"), "Leads", id)).toBeNull();
    expect(events).toEqual([]);

    await records(as("rep")).update("Leads", id, { City: "Van" });
    expect(events).toHaveLength(1);
    expect(await runner.status(as("rep"), "Leads", id)).toMatchObject({ field: "Lead_Status" });
  });
});

describe("taking a transition", () => {
  it("offers the way on, moves the record and frees it at the end", async () => {
    await start();
    const { id } = await lead();
    const status = await runner.status(as("rep"), "Leads", id);
    expect(status).toMatchObject({ field: "Lead_Status", state: { value: "" } });
    expect(status?.transitions.map(({ name }) => name)).toEqual(["call"]);
    await expect(
      records(as("rep")).update("Leads", id, { Lead_Status: "Contacted" }),
    ).rejects.toMatchObject({ messageKey: "recordInBlueprint" });

    const next = await take("rep", id, "call");
    expect(next?.transitions.map(({ name }) => name)).toEqual(["qualify", "junk"]);
    expect(await take("rep", id, "qualify")).toBeNull();
    expect((await stored(id)).Lead_Status).toBe("Pre-Qualified");
    await records(as("rep")).update("Leads", id, { Lead_Status: "Junk Lead" });
    expect((await stored(id)).Lead_Status).toBe("Junk Lead");
  });

  it("gives two people at once one result", async () => {
    await start([
      testTransition("call", [""], "Contacted"),
      testTransition("drop", [""], "Lost Lead"),
    ]);
    const { id } = await lead();
    const [call, drop] = [await form("rep", id, "call"), await form("boss", id, "drop")];
    const results = await Promise.allSettled([
      runner.take(as("rep"), call),
      runner.take(as("boss"), drop),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = results.find((result) => result.status === "rejected");
    expect(lost?.reason).toMatchObject({ code: "conflict", messageKey: "blueprintMoved" });
  });

  it("belongs to owners, their superiors and administrators", async () => {
    await start([
      testTransition("call", [""], "Contacted", {
        before: { owners: [{ kind: "user", id: "rep" }], criteria: null },
      }),
      testTransition("side", ["Contacted"], "Pre-Qualified", {
        before: { owners: [{ kind: "role", id: "side" }], criteria: null },
      }),
    ]);
    const { id } = await lead();
    const body = await form("rep", id, "call");
    // Someone who neither owns the step nor sees the record learns nothing about it.
    await expect(runner.status(as("other"), "Leads", id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(runner.take(as("other"), body)).rejects.toMatchObject({ code: "not_found" });
    await take("boss", id, "call");

    // The owner of the step may take it without access to the record, and loses sight after it.
    expect((await runner.status(as("rep"), "Leads", id))?.transitions).toEqual([]);
    await expect(
      runner.take(as("rep"), { ...body, from: "Contacted", transitionId: "side" }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    expect(await take("other", id, "side")).toBeNull();
    expect((await stored(id)).Lead_Status).toBe("Pre-Qualified");
  });

  it("reads the days of its criteria in the organization's zone, whoever asks", async () => {
    // Still 30 November in New York, already 1 December in Tokyo.
    time = new Date("2026-12-01T02:00:00.000Z");
    const far = { ...as("rep"), timeZone: "Asia/Tokyo", orgTimeZone: "America/New_York" };
    const criteria = {
      rows: [{ field: "Created_Time", comparator: "equal", value: "2026-11-30" }],
      pattern: "1",
    } as never;
    const before = { owners: [{ kind: "record_owner" as const }], criteria };
    await start([testTransition("call", [""], "Contacted", { before })], { criteria });
    const { id } = await system(far).create("Leads", {
      ...{ Last_Name: "Kaya", Company: "Kaya Ltd", Owner: "rep" },
    });
    const status = await runner.status(far, "Leads", id);
    expect(status?.transitions.map(({ name }) => name)).toEqual(["call"]);
  });

  it("offers a transition only while its criteria are met", async () => {
    await start([
      testTransition("call", [""], "Contacted", {
        before: {
          owners: [{ kind: "record_owner" }],
          criteria: {
            rows: [{ field: "City", comparator: "equal", value: "Bursa" }],
            pattern: "1",
          },
        },
      }),
    ]);
    const { id } = await lead({ City: "Izmir" });
    expect((await runner.status(as("rep"), "Leads", id))?.transitions).toEqual([]);
    await expect(take("rep", id, "call")).rejects.toMatchObject({
      messageKey: "blueprintCriteria",
    });
    await system(admin).update("Leads", id, { City: "Bursa" });
    expect(await take("rep", id, "call")).toBeNull();
  });
});

describe("the form of a transition", () => {
  const asking = () =>
    testTransition("call", [""], "Contacted", {
      during: [
        { kind: "message", id: "m", text: "Call $" + "{Last_Name} first" },
        {
          kind: "field",
          id: "f",
          field: "City",
          required: true,
          validation: {
            criteria: {
              rows: [{ field: "City", comparator: "not_equal", value: "Atlantis" }],
              pattern: "1",
            },
            message: "No such city.",
          },
        },
        { kind: "note", id: "n", required: true },
        {
          kind: "checklist",
          id: "c",
          title: "Before",
          required: true,
          options: [
            { id: "1", label: "Read" },
            { id: "2", label: "Greet" },
          ],
        },
      ],
      after: [{ kind: "add_tags", tags: ["Called"] }],
    });

  it("goes on only when it is complete, and writes everything at once", async () => {
    await start([asking(), testTransition("more", ["Contacted"], "Lost Lead")]);
    const { id } = await lead();
    const [offered] = (await runner.status(as("rep"), "Leads", id))?.transitions ?? [];
    expect(offered?.form[0]).toMatchObject({ kind: "message", text: "Call Kaya first" });
    await expect(take("rep", id, "call", { ticked: ["1"] })).rejects.toMatchObject({
      fieldErrors: {
        City: [expect.any(String)],
        "during.n": [expect.any(String)],
        "during.c": [expect.any(String)],
      },
    });
    const rest = { note: "Went <well>", ticked: ["1", "2"] };
    await expect(
      take("rep", id, "call", { ...rest, values: { City: "Atlantis" } }),
    ).rejects.toMatchObject({ fieldErrors: { City: ["No such city."] } });
    expect((await stored(id)).Lead_Status ?? null).toBeNull();
    await expect(
      take("rep", id, "call", { ...rest, values: { City: "Bursa", Company: "Mine" } }),
    ).rejects.toMatchObject({ fieldErrors: { Company: ["field"] } });

    events = [];
    await take("rep", id, "call", { ...rest, values: { City: "Bursa" } });
    expect(await stored(id)).toMatchObject({ Lead_Status: "Contacted", City: "Bursa" });
    const [note] = await system(admin).readAll("Notes", {
      fields: ["Note_Content", "Parent_Id"],
    });
    expect(note?.fields.Note_Content).toBe("<p>Went &#60;well&#62;</p>");
    // The actions belong to the transition's write alone, not to the note.
    expect(events.map(({ module, transition }) => [module, transition?.actions.length])).toEqual([
      ["Leads", 1],
      ["Notes", undefined],
    ]);
  });

  it("keeps a draft that a colleague can finish and that the next state forgets", async () => {
    await start([asking(), testTransition("back", ["Contacted"], "")]);
    const { id } = await lead();
    const draft = await form("rep", id, "call", {
      values: { City: "Bursa" },
      note: "Half",
      ticked: ["1"],
    });
    const saved = await runner.saveDraft(as("rep"), draft);
    expect(saved?.state.value).toBe("");
    expect((await stored(id)).City ?? null).toBeNull();
    const [seen] = (await runner.status(as("boss"), "Leads", id))?.transitions ?? [];
    expect(seen?.draft).toMatchObject({ note: "Half", ticked: ["1"] });
    expect(seen?.form[1]).toMatchObject({ field: "City", value: "Bursa" });
    await take("boss", id, "call", { values: { City: "Bursa" }, note: "x", ticked: ["1", "2"] });
    await take("rep", id, "back");
    expect((await runner.status(as("rep"), "Leads", id))?.transitions[0]?.draft).toBeNull();
  });

  it("keeps no draft in a continuous process or where nothing is entered", async () => {
    await start([asking()], { continuous: true });
    const { id } = await lead();
    const status = await runner.status(as("rep"), "Leads", id);
    expect(status).toMatchObject({ continuous: true, transitions: [{ draftsAllowed: false }] });
    await expect(
      runner.saveDraft(as("rep"), await form("rep", id, "call", { note: "x" })),
    ).rejects.toMatchObject({ messageKey: "blueprintNoDraft" });
  });

  it("follows the member's field permissions", async () => {
    await start([asking()]);
    const { id } = await lead();
    hidden = { City: "hidden" };
    const [offered] = (await runner.status(as("rep"), "Leads", id))?.transitions ?? [];
    expect(offered?.form[1]).toEqual({
      kind: "field",
      id: "f",
      field: null,
      required: true,
      readOnly: true,
      value: null,
    });
    await expect(
      take("rep", id, "call", { values: { City: "Bursa" }, note: "x", ticked: ["1", "2"] }),
    ).rejects.toBeTruthy();
    expect((await stored(id)).City ?? null).toBeNull();

    // Reading the state is enough: the transition moves it, not the member.
    hidden = { Lead_Status: "read_only" };
    await take("rep", id, "call", { values: { City: "Bursa" }, note: "x", ticked: ["1", "2"] });
    expect((await stored(id)).Lead_Status).toBe("Contacted");
    hidden = { Lead_Status: "hidden" };
    expect(await runner.status(as("rep"), "Leads", id)).toBeNull();
  });

  it("carries masks also for people who may see the values, and keeps the values", async () => {
    const message = { kind: "message" as const, id: "m2", text: "In $" + "{City}" };
    const step = asking();
    await start([{ ...step, during: [...step.during, message] }]);
    const { id } = await lead({ City: "Gizlikent" });
    const City = { type: "text" as const, style: "full" as const, count: null, profiles: ["p"] };
    masking = { ...NO_MASKING, enabled: true, fields: { Leads: { City } } };
    const status = await runner.status(as("rep"), "Leads", id);
    expect(JSON.stringify(status)).not.toContain("Gizlikent");
    expect(status?.transitions[0]?.form[1]).toMatchObject({ field: "City", value: "********" });
    const answer = { values: { City: "********" }, note: "x", ticked: ["1", "2"] };
    await take("rep", id, "call", answer);
    expect(await stored(id)).toMatchObject({ Lead_Status: "Contacted", City: "Gizlikent" });
  });

  it("stops at an approval lock", async () => {
    await start();
    const { id } = await lead();
    editable = vi.fn(async () => {
      throw new RecordLockedForApprovalError();
    });
    await expect(take("rep", id, "call")).rejects.toBeInstanceOf(RecordLockedForApprovalError);
    expect((await stored(id)).Lead_Status ?? null).toBeNull();
  });
});

it("lets a step lead back to its own state and still does its work", async () => {
  await start([
    testTransition("again", ["Contacted"], "Contacted", {
      after: [{ kind: "add_tags", tags: ["Again"] }],
    }),
  ]);
  const { id } = await lead({ Lead_Status: "Contacted" });
  time = new Date("2026-12-01T10:00:00.000Z");
  const status = await take("rep", id, "again");
  expect(status?.since).toBe("2026-12-01T10:00:00.000Z");
  expect(events.map(({ transition }) => transition?.name)).toEqual(["again"]);
});

it("lists the work that waits for a member, the longest first", async () => {
  await start();
  const first = await lead();
  time = new Date("2026-12-02T09:00:00.000Z");
  const second = await lead({ Last_Name: "Demir" });
  const ids = async (user: string, scope: "mine" | "all") =>
    (await runner.waiting(as(user), scope)).map(({ recordId }) => recordId);
  expect(await ids("rep", "mine")).toEqual([first.id, second.id]);
  expect(await ids("boss", "mine")).toEqual([]);
  expect(await ids("boss", "all")).toEqual([first.id, second.id]);
  expect(await ids("other", "all")).toEqual([]);
  await system(admin).delete("Leads", [first.id]);
  expect(await runner.waiting(as("rep"))).toMatchObject([
    { name: "Demir", blueprint: "Leads process", transitions: [{ name: "call" }] },
  ]);
  const elsewhere = { ...as("rep"), orgId: testOrg().orgId };
  expect(await runner.waiting(elsewhere)).toEqual([]);
});

it("reports from the timelines how records move through a blueprint", async () => {
  const { id: blueprint } = await start();
  const report = async () => (await setup.usage(admin)).find(({ id }) => id === blueprint);
  const done = await lead();
  const stays = await lead();
  time = new Date("2026-12-01T10:00:00.000Z");
  await take("rep", done.id, "call");
  await take("rep", stays.id, "call");
  time = new Date("2026-12-01T10:30:00.000Z");
  await take("rep", done.id, "qualify");
  const gone = await lead();
  await setup.exclude(admin, blueprint, [gone.id]);
  expect(await report()).toMatchObject({
    entered: 3,
    active: 1,
    completed: 1,
    left: 1,
    time: { count: 1, average: 5400 },
    states: expect.arrayContaining([
      expect.objectContaining({
        value: "",
        active: 0,
        time: { count: 3, average: 2400, shortest: 0, longest: 3600 },
      }),
      expect.objectContaining({
        value: "Contacted",
        active: 1,
        time: { count: 1, average: 1800, shortest: 1800, longest: 1800 },
      }),
    ]),
    transitions: [
      { id: "call", count: 2 },
      { id: "qualify", count: 1 },
      { id: "junk", count: 0 },
    ],
  });
});

it("holds the field against an import, which takes new records in", async () => {
  await start();
  const sourceTimes = { createdTime: "2026-11-01T09:00:00.000Z" };
  const { id } = await system(admin).create(
    "Leads",
    { Last_Name: "Imported", Company: "Import Ltd", Owner: "rep" },
    { sourceTimes },
  );
  expect(await runner.status(as("rep"), "Leads", id)).toMatchObject({ state: { value: "" } });
  await expect(
    system(admin).update("Leads", id, { Lead_Status: "Contacted" }, { sourceTimes }),
  ).rejects.toMatchObject({ messageKey: "recordInBlueprint", reason: "rule" });
  await system(admin).update("Leads", id, { City: "Bursa" }, { sourceTimes });
});

it("keeps to the validation and layout rules of the module", async () => {
  await start();
  const service = new CustomizationService(admin, fixtureCustomizationPort(), true);
  const run = (command: CustomizationCommand) =>
    service.execute(
      "Leads",
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(admin.orgId, "Leads"),
        command,
      },
      [command.type],
    );
  await run({
    type: "layoutRule.save",
    rule: {
      name: "Contacted needs a phone",
      description: "",
      primaryField: "field:Lead_Status",
      active: true,
      conditions: [
        {
          criteria: { field: "field:Lead_Status", comparator: "equal", value: "Contacted" },
          showFields: [],
          showSections: [],
          requireFields: ["field:Phone"],
        },
      ],
    },
  });
  await run({
    type: "validationRule.save",
    rule: {
      field: "field:Lead_Status",
      criteria: { field: "field:Lead_Status", comparator: "equal", value: "Junk Lead" },
      message: "Nothing is junk.",
      executesOn: "create_edit",
      active: true,
    },
  });
  const { id } = await lead();
  await expect(take("rep", id, "call")).rejects.toMatchObject({
    fieldErrors: { Phone: ["This field is required."] },
  });
  await records(as("rep")).update("Leads", id, { Phone: "0212" });
  await take("rep", id, "call");
  await expect(take("rep", id, "junk")).rejects.toMatchObject({
    fieldErrors: { Lead_Status: ["Nothing is junk."] },
  });
  expect(await runner.status(as("rep"), "Leads", id)).toMatchObject({
    state: { value: "Contacted" },
  });
});

describe("a locked record in a process", () => {
  const lock = (
    exemptProfiles: string[] = [],
    restrictedActions: "edit"[] | "delete"[] = ["edit"],
  ) =>
    system(admin).locking.configure("Leads", {
      manual: false,
      automatic: true,
      rules: [
        { name: "Berlin", criteria: { field: "City", comparator: "equal", value: "Berlin" } },
      ],
      exemptProfiles,
      restrictedActions,
      // Even an open state field is only changed by whoever may edit the record.
      editableFields: ["Lead_Status"],
    });

  it("stands still for everybody the lock binds, and can be locked by a step", async () => {
    await start();
    const { id } = await lead();
    const { id: other } = await lead();
    const body = await form("rep", id, "call");
    await lock();
    await system(admin).update("Leads", id, { City: "Berlin" });
    expect((await runner.status(as("rep"), "Leads", id))?.transitions).toEqual([]);
    expect((await runner.waiting(as("rep"))).map(({ recordId }) => recordId)).toEqual([other]);
    await expect(runner.take(as("rep"), body)).rejects.toMatchObject({ code: "record_locked" });
    expect((await stored(id)).Lead_Status).toBeNull();

    await lock(["p"]);
    await take("rep", id, "call");
    expect(await stored(id)).toMatchObject({ Lead_Status: "Contacted", Locked__s: true });
    await lock([], ["delete"]);
    expect(await take("rep", id, "qualify")).toBeNull();
  });
});

it("keeps the process of a related record that is deleted and restored with its parent", async () => {
  const definition = testDefinition([
    testTransition("propose", ["Qualification"], "Proposal/Price Quote"),
  ]);
  const { id: blueprintId, revision } = await setup.create(admin, {
    name: "Deals",
    description: "",
    module: "Deals",
    field: "Stage",
    criteria: null,
    continuous: false,
  });
  await setup.publish(admin, blueprintId, revision, {
    head: { name: "Deals", description: "" },
    definition,
  });
  const service = system(admin);
  const account = await service.create("Accounts", { Account_Name: "Parent" });
  const deal = await service.create("Deals", {
    Deal_Name: "Deal",
    Account_Name: { module: "Accounts", id: account.id },
    Stage: "Qualification",
    Closing_Date: "2027-01-31",
  });
  const names = async () =>
    (await runner.status(admin, "Deals", deal.id))?.transitions.map(({ name }) => name);
  expect(await names()).toEqual(["propose"]);
  await service.delete("Accounts", [account.id]);
  expect(await runner.waiting(admin, "all")).toEqual([]);
  const [entry] = (await service.recycleBin.list()).entries;
  await service.recycleBin.restore([entry?.id ?? ""]);
  expect(await names()).toEqual(["propose"]);
});
