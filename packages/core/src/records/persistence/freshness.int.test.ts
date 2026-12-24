import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { CustomizationCommand } from "../../customization/commands";
import { fieldBase } from "../../customization/test-fields";
import type { OrgContext } from "../../tenancy/types";
import type { RecordData, RecordInput } from "../contract";
import {
  createFixtureRecordService,
  type FixtureRecordServiceOptions,
  openRecordStore,
} from "../fixture";
import { forgetRecordStoresForTests, loadedStore } from "../fixture/open-store";
import type { PendingWrites } from "../fixture/store";
import type { RecordWriteObserver } from "../write-observer";
import { encodeValue } from "./codec";
import { createRecordPersistence, installRecordPersistence } from "./index";
import type { NeighbourTask } from "./neighbour-probe/main";

/**
 * This process and a second real one work on the same organization. Whatever the other one has
 * answered as saved must be in the next answer here, and nothing more than that may be loaded.
 */
let admin: pg.Client;
let db: Database;
let url = "";
let repository: RecordStoreRepository;
let observer: RecordWriteObserver | undefined;
let ctx: OrgContext;
const children: ChildProcess[] = [];

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const app = new URL(process.env.DATABASE_URL ?? "");
  app.username = "crm_app";
  app.password = "test-runtime";
  url = app.toString();
  db = createDb(url);
  repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (actor) => actor.userId,
      writeObserver: () => observer as RecordWriteObserver,
    }),
  );
});
beforeEach(async () => {
  observer = undefined;
  ctx = {
    orgId: randomUUID(),
    orgSlug: "two",
    orgName: "Two Servers",
    userId: "member",
    role: "admin",
  };
  await openRecordStore(ctx);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const child of children.splice(0)) {
    child.stdin?.end();
    if (child.exitCode === null) await once(child, "exit");
  }
  forgetRecordStoresForTests();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
  await admin?.end();
});

const here = (options?: FixtureRecordServiceOptions) => createFixtureRecordService(ctx, options);
const lead = (Last_Name: string, extra: RecordInput = {}): RecordInput => ({
  Last_Name,
  Company: "Example",
  ...extra,
});
const all = { viewId: "all-leads", page: 1, perPage: 10 } as const;
const names = (records: readonly RecordData[]) => records.map(({ fields }) => fields.Last_Name);

async function neighbour() {
  const child = spawn(
    process.execPath,
    [
      createRequire(import.meta.url).resolve("tsx/cli"),
      fileURLToPath(new URL("./neighbour-probe/main.ts", import.meta.url)),
      JSON.stringify({ ctx, url }),
    ],
    { env: process.env, stdio: ["pipe", "pipe", "inherit"] },
  );
  children.push(child);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  if ((await lines.next()).value !== "ready") throw new Error("The other process did not start.");
  const run = async (task: NeighbourTask) => {
    child.stdin.write(`${JSON.stringify(task)}\n`);
    const answer = JSON.parse(String((await lines.next()).value));
    if (answer.error) throw new Error(answer.error);
    return answer.value;
  };
  return {
    call: (call: string, ...args: unknown[]) => run({ call, args }),
    customize: (module: string, customize: CustomizationCommand) => run({ customize, module }),
  };
}
/** Everything in memory, order included. */
const memory = () => {
  const store = loadedStore(ctx.orgId);
  const list = (value: unknown): unknown =>
    value instanceof Map ? [...value].map(([key, item]) => [key, list(item)]) : value;
  if (!store) throw new Error("The store is not open.");
  const { modules, history, deletions, customization, views, links, locking, sequence } = store;
  return {
    modules: [...modules].map(([name, state]) => [
      name,
      Object.entries(state)
        .filter(([, value]) => value !== undefined && !(value instanceof Map && !value.size))
        .map(([key, value]) => [key, list(value)])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ]),
    ...{ history: list(history), deletions: list(deletions), customization: list(customization) },
    ...{ views: list(views), links: list(links), locking: list(locking), sequence },
  };
};

it("shows what another process changed, created and deleted to the next read", async () => {
  const mine = await here().create("Leads", lead("Mine"));
  const gone = await here().create("Leads", lead("Gone"));
  const other = await neighbour();
  const load = vi.spyOn(repository, "load");

  await other.call("update", "Leads", mine.id, { Company: "Theirs" });
  expect((await here().get("Leads", mine.id)).fields.Company).toBe("Theirs");

  const added = await other.call("create", "Leads", lead("Added"));
  expect(await here().count("Leads", all)).toBe(3);

  await other.call("delete", "Leads", [gone.id]);
  await expect(here().get("Leads", gone.id)).rejects.toThrow("not found");
  const { entries } = await here().recycleBin.list({ module: "Leads" });
  expect(entries.map((entry) => entry.recordId)).toEqual([gone.id]);

  // A restored record is a new row: it stands where a fresh load would put it.
  await other.call("recycleBin.restore", [entries[0]?.id]);
  expect((await here().get("Leads", gone.id)).fields.Last_Name).toBe("Gone");
  const tag = await other.call("tags.createTag", "Leads", { name: "Hot", color: null });
  await other.call("tags.addTags", "Leads", added.id, [tag.id]);
  expect((await here().get("Leads", added.id)).fields.Tag).toEqual([{ id: tag.id, name: "Hot" }]);

  expect(load).not.toHaveBeenCalled();
  const caughtUp = memory();
  forgetRecordStoresForTests();
  await openRecordStore(ctx);
  expect(caughtUp).toEqual(memory());
}, 60_000);

it("shares a record with what another process has shared in mind", async () => {
  const { id } = await here().create("Leads", lead("Shared"));
  const other = await neighbour();
  const input = (person: string, revision: string | null) => ({
    ...{ type: "private" as const, revision },
    members: [{ kind: "user" as const, id: person, level: "read" as const, related: false }],
  });
  const answers = await Promise.allSettled([
    here().sharing.save("Leads", id, input("ada", null)),
    other.call("sharing.save", "Leads", id, input("bob", null)),
  ]);
  expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  const { share } = await here().sharing.info("Leads", id);
  expect((await other.call("sharing.info", "Leads", id)).share).toEqual(share);

  await other.call("sharing.revoke", "Leads", id);
  expect((await here().sharing.info("Leads", id)).type).toBeNull();
  const stale = here().sharing.save("Leads", id, input("ada", share?.revision ?? null));
  await expect(stale).rejects.toThrow("Somebody else changed the sharing");
}, 60_000);

it("shows settings, fields and views another process saved", async () => {
  const { id } = await here().create("Leads", lead("Kept"));
  const long = here();
  await long.getModuleProjection("Leads");
  const other = await neighbour();

  await other.customize("Leads", {
    type: "field.create",
    field: {
      ...fieldBase,
      apiName: "Region_Code",
      label: "Region code",
      dataType: "text",
      maxLength: 20,
    },
  });
  const { fields } = await here().getModuleProjection("Leads");
  expect(fields.map((field) => field.apiName)).toContain("Region_Code");
  await here().update("Leads", id, { Region_Code: "TR-34" });
  expect((await other.call("get", "Leads", id)).fields.Region_Code).toBe("TR-34");

  const view = await other.call("createView", "Leads", {
    name: "By region",
    columns: ["Region_Code"],
    criteria: { field: "Region_Code", comparator: "equal", value: "TR-34" },
    sort: { field: "Region_Code", order: "asc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  expect(names((await here().list("Leads", { ...all, viewId: view.id })).records)).toEqual([
    "Kept",
  ]);

  await other.call("locking.configure", "Leads", {
    ...{ manual: true, automatic: false, rules: [], exemptProfiles: [], applyToExisting: false },
    ...{ restrictedActions: ["edit"], editableFields: [] },
  });
  await other.call("locking.lock", "Leads", id, "Signed");
  await expect(here().update("Leads", id, { Company: "X" })).rejects.toMatchObject({
    code: "record_locked",
  });
}, 60_000);

it("keeps the changes both processes make to one record", async () => {
  const { id } = await here().create("Leads", lead("Shared"));
  const other = await neighbour();
  const service = here();
  await service.get("Leads", id);
  for (let round = 0; round < 5; round++)
    await Promise.all([
      other.call("update", "Leads", id, { City: `City ${round}` }),
      service.update("Leads", id, { Phone: `555-${round}` }),
    ]);
  const expected = { City: "City 4", Phone: "555-4" };
  expect((await here().get("Leads", id)).fields).toMatchObject(expected);
  expect((await other.call("get", "Leads", id)).fields).toMatchObject(expected);
}, 60_000);

it("keeps the members both processes add to one team, and the limit of the split", async () => {
  const ids = ["member", ...Array.from({ length: 5 }, (_, index) => `guest-${index}`)];
  const mine = () => here({ listMemberIds: async () => ids }).dealTeams;
  const settings = await mine().configure(
    {
      layoutIds: ["Deals:layout:default"],
      roles: [{ name: "Engineer", active: true, revenue: 0, overlay: 0 }],
      ...{ preferred: false, splits: { revenue: true, overlay: false } },
    },
    0,
  );
  const role = settings.roles[0]?.id ?? "";
  const account = await here().create("Accounts", { Account_Name: "Port" });
  const { id } = await here().create("Deals", {
    ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
    ...{ Account_Name: { module: "Accounts", id: account.id }, Amount: 100 },
  } as never);
  const share = (user: string | undefined, value: number) => ({
    ...{ user: user ?? "", role, access: "read" as const },
    revenue: { by: "percent" as const, value },
  });
  await mine().add(id, [share(ids[1], 1), share(ids[2], 1)]);
  const other = await neighbour();
  for (let round = 2; round < 7; round++)
    await Promise.all([
      other.call("dealTeams.change", id, share(ids[1], round)),
      mine().change(id, share(ids[2], round)),
    ]);
  const percents = async () =>
    (await mine().of(id))?.lines.map(({ user, percent }) => [user, percent]);
  expect(await percents()).toEqual([
    ["member", 88],
    [ids[1], 6],
    [ids[2], 6],
  ]);
  expect((await other.call("dealTeams.of", id)).lines).toEqual((await mine().of(id))?.lines);
  // Each fits alone and both together do not: one of the two is refused.
  const answers = await Promise.allSettled([
    other.call("dealTeams.change", id, share(ids[1], 60)),
    mine().change(id, share(ids[2], 60)),
  ]);
  expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await percents())?.[0]).toEqual(["member", 34]);
  // Taken out there, closed here with the next request.
  await other.call("dealTeams.remove", id, ids[1]);
  expect((await mine().of(id))?.lines.map(({ user }) => user)).toEqual(["member", ids[2]]);
}, 60_000);

it("keeps one state for a unit, the pages of a list and a long read that are running", async () => {
  await here().atomically(async () => {
    for (let index = 0; index < 25; index++)
      await here().create("Leads", lead(`Lead ${String(index).padStart(2, "0")}`));
  });
  const other = await neighbour();
  const query = { ...all, sort: { field: "Last_Name", order: "asc" } } as const;
  const pages = here();
  const first = await pages.list("Leads", query);
  const scan = (await here().scan("Leads"))[Symbol.iterator]();
  const seen = [scan.next().value];

  const [target] = first.records;
  if (!target) throw new Error("No lead.");
  await other.call("update", "Leads", target.id, { Last_Name: "Lead 99" });
  // Another request of this process brings the change in while the others are still reading.
  expect((await here().get("Leads", target.id)).fields.Last_Name).toBe("Lead 99");

  const rest = [
    ...(await pages.list("Leads", { ...query, page: 2 })).records,
    ...(await pages.list("Leads", { ...query, page: 3 })).records,
  ];
  expect(names([...first.records, ...rest])).toEqual(
    Array.from({ length: 25 }, (_, index) => `Lead ${String(index).padStart(2, "0")}`),
  );
  for (let step = scan.next(); !step.done; step = scan.next()) seen.push(step.value);
  expect(names(seen.flatMap((record) => record ?? []))).not.toContain("Lead 99");

  const states: unknown[] = [];
  await here().atomically(async () => {
    const service = here();
    const before = (await service.get("Leads", target.id)).fields.City;
    if (!states.length) await other.call("update", "Leads", target.id, { City: "Theirs" });
    await service.update("Leads", target.id, { State: "Mine" });
    const after = (await service.get("Leads", target.id)).fields;
    states.push([before ?? null, after.City ?? null, after.State]);
  });
  // The first run saw one state from start to end, and the second one started on the newer one.
  expect(states).toEqual([
    [null, null, "Mine"],
    ["Theirs", "Theirs", "Mine"],
  ]);
  expect((await here().get("Leads", target.id)).fields).toMatchObject({
    City: "Theirs",
    State: "Mine",
  });
}, 60_000);

it("reads anew with a service that rested or is in use for long", async () => {
  const { id } = await here().create("Leads", lead("Long"));
  const other = await neighbour();
  const service = here();
  const city = async () => (await service.get("Leads", id)).fields.City ?? null;
  expect(await city()).toBeNull();
  const start = Date.now();
  await other.call("update", "Leads", id, { City: "A" });
  vi.useFakeTimers({ toFake: ["Date"], now: start + 6_000 });
  expect(await city()).toBe("A");
  await other.call("update", "Leads", id, { City: "B" });
  for (let second = 8; second < 64; second += 4) {
    vi.setSystemTime(start + second * 1_000);
    expect(await city()).toBe("A");
  }
  vi.setSystemTime(start + 67_000);
  expect(await city()).toBe("B");
}, 60_000);

it("does not keep readers waiting for a write that is still being submitted", async () => {
  const { id } = await here().create("Leads", lead("Shared"));
  const other = await neighbour();
  let release = () => {};
  let started = () => {};
  const submitting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const slow = here({
    writeObserver: {
      assertEditable: async () => {},
      submit: () => {
        started();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
      afterWrite: async () => {},
    },
  });
  const write = slow.create("Leads", lead("Slow"));
  await submitting;
  await other.call("update", "Leads", id, { Company: "Theirs" });
  expect((await here().get("Leads", id)).fields.Company).toBe("Theirs");
  release();
  const created = await write;
  expect((await here().get("Leads", created.id)).fields.Last_Name).toBe("Slow");
  expect((await here().get("Leads", id)).fields.Company).toBe("Theirs");
  await here().update("Leads", created.id, { City: "Not locked" });
}, 60_000);

it("loads nothing when nothing changed, for its own commits, and once for many readers", async () => {
  const load = vi.spyOn(repository, "load");
  const changes = vi.spyOn(repository, "changesSince");
  const { id } = await here().create("Leads", lead("Mine"));
  await here().update("Leads", id, { City: "A" });
  await Promise.all(Array.from({ length: 10 }, () => here().get("Leads", id)));
  expect(changes).not.toHaveBeenCalled();

  const other = await neighbour();
  await other.call("update", "Leads", id, { City: "B" });
  const head = vi.spyOn(repository, "head");
  const seen = await Promise.all(Array.from({ length: 10 }, () => here().get("Leads", id)));
  expect(new Set(seen.map(({ fields }) => fields.City))).toEqual(new Set(["B"]));
  expect(changes).toHaveBeenCalledTimes(1);
  expect(head.mock.calls.length).toBeLessThanOrEqual(2);
  expect(load).not.toHaveBeenCalled();

  // Commits that are no longer listed: everything is loaded, once.
  await other.call("update", "Leads", id, { City: "C" });
  await admin.query("delete from record_store_commits where organization_id = $1", [ctx.orgId]);
  expect((await here().get("Leads", id)).fields.City).toBe("C");
  expect((await here().get("Leads", id)).fields.City).toBe("C");
  expect(load).toHaveBeenCalledTimes(1);
}, 60_000);

it("shows a request that joins the first load what was stored before it came", async () => {
  const { id } = await here().create("Leads", lead("Early"));
  const other = await neighbour();
  forgetRecordStoresForTests();
  const read = repository.load;
  let finish = () => {};
  let started = () => {};
  const loaded = new Promise<void>((resolve) => {
    started = resolve;
  });
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const load = vi.spyOn(repository, "load").mockImplementationOnce(async (orgId) => {
    const stored = await read(orgId);
    started();
    await held;
    return stored;
  });
  const first = here().get("Leads", id);
  await loaded;
  await other.call("update", "Leads", id, { City: "Stored" });
  const second = here().get("Leads", id);
  finish();
  await first;
  expect((await second).fields.City).toBe("Stored");
  expect(load).toHaveBeenCalledTimes(1);
}, 60_000);

it("leaves the observers of a write to the process that made it, unless that one is gone", async () => {
  const { id } = await here().create("Leads", lead("Watched"));
  const afterWrite = vi.fn(async () => {});
  observer = { assertEditable: async () => {}, afterWrite };
  const record = await here().get("Leads", id);
  const event: PendingWrites = {
    id: randomUUID(),
    actor: ctx,
    writes: [
      { eventId: randomUUID(), module: "Leads", kind: "edit", record, previous: record, label: "" },
    ],
    ...{ deletions: [], restored: [], submitted: true, attempts: 0 },
  };
  // What a commit of another process looks like before its observers are done.
  const { revision } = (await repository.head(ctx.orgId)) ?? { revision: 0 };
  await repository.commit(ctx.orgId, revision, {
    upserts: [{ kind: "event", module: "", key: event.id, json: encodeValue(event) }],
    deletes: [],
  });
  await here().get("Leads", id);
  await here().update("Leads", id, { City: "A" });
  expect(afterWrite).not.toHaveBeenCalled();

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
  await here().update("Leads", id, { City: "B" });
  await vi.waitFor(() => expect(afterWrite).toHaveBeenCalledTimes(1));
}, 60_000);
