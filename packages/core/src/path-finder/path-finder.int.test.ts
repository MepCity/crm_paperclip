import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import type { BlobStore } from "../attachments/blob-store";
import { erasePerson, saveComplianceSettings } from "../compliance";
import { NO_COMPLIANCE } from "../compliance/model";
import { carried, itemsOf } from "../configuration/items";
import { drizzleQuery, readRaw } from "../configuration/read";
import { getDb } from "../database";
import type { RecordData } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  createPathFinder,
  createPathFinderTracker,
  type FinderDetail,
  getPathFinder,
  invalidatePathFinder,
  pathFinderReports,
  pathFinderTrails,
  pathFinderVisits,
  processPathFinderEvents,
  savePathFinder,
  type Touchpoint,
  type TrackingStage,
} from ".";

const tracker = createPathFinderTracker((ctx) => createFixtureRecordService(ctx, { system: true }));
const stage = (
  id: string,
  type: Touchpoint,
  {
    module = "Leads",
    identifier = "Email",
    end = false,
  }: {
    module?: string;
    identifier?: string;
    end?: boolean;
  } = {},
): TrackingStage => ({
  id,
  name: id,
  end,
  description: "",
  touchpoints: [
    { id: "point", module, type, layout: null, criteria: null, identifiers: [identifier] },
  ],
});
const opened = stage("opened", "record_create");
const closed = stage("closed", "email_sent", { end: true });

const rows = async (ctx: OrgContext, statement: ReturnType<typeof sql>) =>
  (await withOrg(ctx, (tx) => tx.execute(statement))).rows as Record<string, unknown>[];

async function setup(stages: readonly TrackingStage[]) {
  const { ctx } = await createTestOrganization();
  const finder = await createPathFinder(ctx, { name: "Tracked path", description: "" });
  const active = await publish(ctx, finder, stages, "start");
  const records = createFixtureRecordService(ctx, { writeObserver: tracker.observer(ctx) });
  return { ctx, finder: active, records };
}

function publish(
  ctx: OrgContext,
  finder: FinderDetail,
  stages: readonly TrackingStage[],
  mode: "start" | "new_version" | "override",
) {
  return savePathFinder(
    ctx,
    finder.id,
    {
      name: finder.name,
      description: finder.description,
      stages: stages.map((stage) => ({
        ...stage,
        touchpoints: stage.touchpoints.map((point) => ({
          ...point,
          identifiers: [...point.identifiers],
        })),
      })),
      updatedAt: finder.updatedAt,
      mode,
    },
    invalidatePathFinder,
  );
}

async function flush(ctx: OrgContext) {
  const pending = await rows(
    ctx,
    sql`SELECT id FROM path_finder_events
    WHERE organization_id = ${ctx.orgId} AND facts IS NOT NULL ORDER BY occurred_at, event_order`,
  );
  await Promise.all(pending.map(({ id }) => processPathFinderEvents(ctx, String(id))));
}

async function send(ctx: OrgContext, record: RecordData) {
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "email_sent",
    occurredAt: new Date().toISOString(),
    record,
  });
}

it("serializes simultaneous visits, lists repeated states in order and starts over after an end", async () => {
  const { ctx, finder } = await setup([opened, closed]);
  const stamp = new Date(Date.now() + 10).toISOString();
  const email = "sequence@example.test";
  const first = { id: "1", fields: { Email: email } };
  const second = { id: "2", fields: { Email: ` ${email.toUpperCase()} ` } };
  await Promise.all(
    [first, second].map((record) =>
      tracker.capture(ctx, {
        id: randomUUID(),
        type: "record_create",
        module: "Leads",
        record,
        occurredAt: stamp,
      }),
    ),
  );
  await flush(ctx);
  const { trails } = await pathFinderTrails(ctx, finder.id, 0);
  expect(trails).toHaveLength(1);
  expect(trails[0]?.previous).toBe("opened");
  expect(await pathFinderReports(ctx, finder, [])).toMatchObject({
    paths: [{ states: ["opened", "opened"], count: 1 }],
    flows: [{ from: "opened", to: "opened", count: 1 }],
  });
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "email_sent",
    record: first,
    occurredAt: new Date(Date.parse(stamp) + 1).toISOString(),
  });
  await flush(ctx);
  expect((await pathFinderTrails(ctx, finder.id, 0)).trails).toHaveLength(0);
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "record_create",
    record: first,
    occurredAt: new Date(Date.parse(stamp) + 2).toISOString(),
  });
  await flush(ctx);
  expect((await pathFinderTrails(ctx, finder.id, 0)).trails[0]?.id).not.toBe(trails[0]?.id);
  expect((await pathFinderReports(ctx, finder, ["closed"])).paths).toEqual([
    { states: ["opened", "opened", "closed"], count: 1 },
  ]);
});

it("keeps older versions for open trails and overrides the active version in place", async () => {
  const { ctx, records, finder } = await setup([opened, closed]);
  const old = await records.create("Leads", {
    Last_Name: "Earlier",
    Company: "Example",
    Email: "older@example.test",
  });
  await flush(ctx);
  const published = await publish(
    ctx,
    finder,
    [stage("started", "record_create"), stage("finished", "email_sent", { end: true })],
    "new_version",
  );
  const fresh = await records.create("Leads", {
    Last_Name: "Later",
    Company: "Example",
    Email: "newer@example.test",
  });
  await flush(ctx);
  const overwritten = await publish(
    ctx,
    published,
    [stage("started", "record_create"), stage("completed", "email_sent", { end: true })],
    "override",
  );
  expect(overwritten.activeVersion).toBe(2);
  await send(ctx, old);
  await send(ctx, fresh);
  await flush(ctx);
  expect((await pathFinderReports(ctx, overwritten, [])).paths).toEqual([
    { states: ["opened", "closed"], count: 1 },
    { states: ["started", "completed"], count: 1 },
  ]);
});

it("carries a lead match through conversion to both the contact and account", async () => {
  const converted = stage("converted", "record_conversion");
  const onlyDescription = (stage: TrackingStage, value: string): TrackingStage => ({
    ...stage,
    touchpoints: stage.touchpoints.map((point) => ({
      ...point,
      criteria: { field: "Description", comparator: "equal", value },
    })),
  });
  const contactEdit = onlyDescription(
    stage("contact", "record_edit", { module: "Contacts" }),
    "Contact update",
  );
  const accountEdit = onlyDescription(
    stage("account", "record_edit", { module: "Accounts", identifier: "Phone", end: true }),
    "Account update",
  );
  const { ctx, records, finder } = await setup([opened, converted, contactEdit, accountEdit]);
  const lead = await records.create("Leads", {
    Last_Name: "Inbound",
    Company: "Example",
    Email: "conversion@example.test",
  });
  await flush(ctx);
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const contact = await records.create("Contacts", { Last_Name: "Reused" });
  await records.convertLead(lead.id, {
    contact: { reuseId: contact.id },
    account: { reuseId: account.id },
  });
  await records.update("Contacts", contact.id, { Description: "Contact update" });
  await records.update("Accounts", account.id, { Description: "Account update" });
  await flush(ctx);
  const paths = (await pathFinderReports(ctx, finder, [])).paths;
  expect(paths).toContainEqual({ states: ["opened", "converted", "contact", "account"], count: 1 });
  expect((await pathFinderTrails(ctx, finder.id, 0)).trails).toHaveLength(0);
});

it("unlinks deleted and erased records, discards their pending facts and isolates organizations", async () => {
  const { ctx, records, finder } = await setup([opened, closed]);
  const foreign = (await createTestOrganization()).ctx;
  const member = await addAccessTestMember(ctx, { profile: "standard" });
  await expect(
    createPathFinder(member.ctx, { name: "Blocked", description: "" }),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(getPathFinder(foreign, finder.id)).rejects.toMatchObject({ code: "not_found" });
  expect((await pathFinderReports(foreign, finder, [])).paths).toEqual([]);
  const { revision: _revision, ...settings } = NO_COMPLIANCE;
  await saveComplianceSettings(ctx, { ...settings, enabled: true, modules: ["Leads"] }, 0);
  const lead = await records.create("Leads", {
    Last_Name: "Tracked",
    Company: "Example",
    Email: "erase@example.test",
  });
  const removed = await records.create("Leads", {
    Last_Name: "Removed",
    Company: "Example",
    Email: "remove@example.test",
  });
  await flush(ctx);
  const { trails } = await pathFinderTrails(ctx, finder.id, 0);
  expect(trails).toHaveLength(2);
  await expect(pathFinderVisits(foreign, finder.id, trails[0]?.id ?? "")).rejects.toMatchObject({
    code: "not_found",
  });
  await send(ctx, lead);
  await erasePerson(ctx, { delete: async () => {} } as unknown as BlobStore, "Leads", lead.id, {
    block: false,
    expected: 1,
  });
  await records.delete("Leads", [removed.id]);
  await flush(ctx);
  for (const trail of trails)
    expect(await pathFinderVisits(ctx, finder.id, trail.id)).toEqual([
      expect.objectContaining({ recordId: null, module: null, stage: "opened" }),
    ]);
  expect(
    await rows(
      ctx,
      sql`SELECT identifiers FROM path_finder_trails WHERE organization_id = ${ctx.orgId}`,
    ),
  ).toEqual([{ identifiers: [] }, { identifiers: [] }]);
});

it("does no extra database query for record writes after a cached inactive check", async () => {
  const { ctx } = await createTestOrganization();
  const records = createFixtureRecordService(ctx, { writeObserver: tracker.observer(ctx) });
  await records.create("Leads", { Last_Name: "First", Company: "Example" });
  const transaction = vi.spyOn(getDb(), "transaction");
  try {
    await records.create("Leads", { Last_Name: "Second", Company: "Example" });
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    transaction.mockRestore();
  }
});

it("ignores events before tracking and reports when either daily limit is reached", async () => {
  const { ctx, finder } = await setup([opened, closed]);
  const record = { id: "1", fields: { Email: "limited@example.test" } };
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "record_create",
    record,
    occurredAt: new Date(Date.now() - 86_400_000).toISOString(),
  });
  expect(
    await rows(ctx, sql`SELECT id FROM path_finder_events WHERE organization_id = ${ctx.orgId}`),
  ).toEqual([]);
  const day = sql`(now() AT TIME ZONE ${ctx.orgTimeZone ?? "Europe/Istanbul"})::date`;
  await rows(
    ctx,
    sql`INSERT INTO path_finder_daily (organization_id, day, trails)
    VALUES (${ctx.orgId}, ${day}, 50000)`,
  );
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "record_create",
    record,
    occurredAt: new Date().toISOString(),
  });
  await flush(ctx);
  expect((await getPathFinder(ctx, finder.id)).limited).toBe(true);
  await rows(
    ctx,
    sql`UPDATE path_finder_daily SET trails = 0, visits = 100000, limited = false
    WHERE organization_id = ${ctx.orgId} AND day = ${day}`,
  );
  await tracker.capture(ctx, {
    id: randomUUID(),
    module: "Leads",
    type: "record_create",
    record,
    occurredAt: new Date().toISOString(),
  });
  await flush(ctx);
  expect((await getPathFinder(ctx, finder.id)).limited).toBe(true);
  expect((await pathFinderReports(ctx, finder, [])).paths).toEqual([]);
});

it("packages only the configuration as a draft", async () => {
  const { ctx, records, finder } = await setup([opened, closed]);
  await records.create("Leads", {
    Last_Name: "Tracked",
    Company: "Example",
    Email: "pack@example.test",
  });
  await flush(ctx);
  const config = await withOrg(ctx, (tx) => readRaw(drizzleQuery(tx), ctx.orgId));
  const item = itemsOf(config).get(`path_finder/${finder.id}`);
  expect(item).toBeDefined();
  if (!item) throw new Error("Expected PathFinder configuration.");
  expect(carried(item, randomUUID())).toMatchObject({
    row: { status: "draft", active_version: null, tracking_since: null },
  });
  expect([...config.tables.keys()].filter((table) => table.startsWith("path_finder"))).toEqual([
    "path_finders",
  ]);
});
