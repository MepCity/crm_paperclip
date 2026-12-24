import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../../access";
import type { ListQuery } from "../contract";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "./index";
import { loadedStore } from "./open-store";
import { VersionedMap } from "./versioned-map";

/**
 * A list is evaluated over the whole module. Reading its pages one after another must not repeat
 * that for every page, and must still answer exactly like separate requests do.
 */
let ORG = "";
let counter = 0;
const ctxFor = (userId: string) => ({
  orgId: ORG,
  orgSlug: "scans",
  orgName: "Scans",
  userId,
  role: "admin" as const,
});
const serviceFor = (userId = "alice", options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(ctxFor(userId), {
    listMemberIds: async () => ["alice", "bob"],
    ...options,
  });
/** Bob: a standard member who sees his own leads only, and no phone numbers. */
const restricted = () => {
  const data: AccessData = {
    orgId: ORG,
    userId: "bob",
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [{ module: "Leads", field: "Phone", access: "hidden" }],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: ["alice", "bob"].map((userId) => ({ userId, roleId: "r", profileId: "p" })),
    groupMembers: [],
    defaults: [],
    rules: [],
  };
  return serviceFor("bob", { access: async () => buildAccessSnapshot(data) });
};
const scansOf = (module: string) => {
  const records = loadedStore(ORG)?.modules.get(module)?.records;
  if (!records) throw new Error("No such module.");
  return vi.spyOn(records, "values");
};
const query = (page: number, extra: Partial<ListQuery> = {}): ListQuery => ({
  viewId: "all-leads",
  page,
  perPage: 10,
  filters: { field: "Company", comparator: "starts_with", value: "Scan Co" },
  sort: { field: "Last_Name", order: "asc" },
  ...extra,
});

beforeEach(async () => {
  ORG = `org-scans-${++counter}`;
  const service = serviceFor();
  await service.atomically(async () => {
    for (let index = 0; index < 35; index++)
      await service.create("Leads", {
        Last_Name: `Scan ${String(index).padStart(2, "0")}`,
        Company: "Scan Co",
        Phone: `555-${index}`,
        Owner: index % 3 ? "alice" : "bob",
      });
  });
});
afterEach(() => vi.restoreAllMocks());

it("reads the module once for all pages and the count", async () => {
  const scans = scansOf("Leads");
  const service = serviceFor();
  const names: unknown[] = [];
  for (let page = 1; page <= 4; page++) {
    const result = await service.list("Leads", query(page));
    expect(result.moreRecords).toBe(page < 4);
    names.push(...result.records.map((record) => record.fields.Last_Name));
  }
  expect(await service.count("Leads", query(1))).toBe(35);
  expect(scans).toHaveBeenCalledTimes(1);
  expect(names).toEqual(
    Array.from({ length: 35 }, (_, index) => `Scan ${String(index).padStart(2, "0")}`),
  );
  // Another order, filter or search is another question.
  const last = await service.list("Leads", query(1, { sort: { field: "id", order: "asc" } }));
  expect(last.records[0]?.fields.Last_Name).toBe("Scan 00");
  expect(await service.count("Leads", query(1, { search: "scan 07" }))).toBe(1);
  expect(
    await service.count(
      "Leads",
      query(1, { filters: { field: "Last_Name", comparator: "equal", value: "Scan 03" } }),
    ),
  ).toBe(1);
});

it("gives a restricted member on every page what a request of its own gives", async () => {
  const service = restricted();
  let seen = 0;
  for (const page of [1, 2]) {
    const result = await service.list("Leads", query(page));
    expect(result).toEqual(await restricted().list("Leads", query(page)));
    for (const { fields } of result.records) {
      expect(fields.Owner).toBe("bob");
      expect(fields).not.toHaveProperty("Phone");
    }
    seen += result.records.length;
  }
  expect(seen).toBe(12);
  expect(await service.count("Leads", query(1))).toBe(12);
  await expect(
    service.list("Leads", query(1, { sort: { field: "Phone", order: "asc" } })),
  ).rejects.toMatchObject({ code: "field_forbidden" });
});

it("shows a write to the next read of the same service", async () => {
  const service = serviceFor();
  const [first] = (await service.list("Leads", query(1))).records;
  if (!first) throw new Error("No lead.");
  await service.update("Leads", first.id, { Last_Name: "Scan 99" });
  expect((await service.list("Leads", query(4))).records.at(-1)?.fields.Last_Name).toBe("Scan 99");
  await serviceFor("bob").delete("Leads", [first.id]);
  expect(await service.count("Leads", query(1))).toBe(34);
});

it("does not hand out what it keeps", async () => {
  const service = serviceFor();
  const [record] = (await service.list("Leads", query(1))).records;
  if (!record) throw new Error("No lead.");
  Object.assign(record.fields, { Last_Name: "Changed by the caller" });
  expect((await service.list("Leads", query(1))).records[0]?.fields.Last_Name).toBe("Scan 00");
});

it("asks again when time passes or the caller's own read rule may have changed", async () => {
  let now = new Date("2026-06-01T09:00:00Z");
  await serviceFor().create("Events", {
    Event_Title: "Soon over",
    Meeting_Venue__s: "In-office",
    Start_DateTime: "2026-06-01T08:00:00Z",
    End_DateTime: "2026-06-01T09:00:04Z",
  });
  const open: ListQuery = {
    viewId: "all-meetings",
    page: 1,
    perPage: 100,
    filters: {
      groupOperator: "and",
      group: [
        { field: "Event_Title", comparator: "equal", value: "Soon over" },
        { field: "End_DateTime", comparator: "greater_than", value: { token: "CURRENTTIME" } },
      ],
    },
  };
  const service = serviceFor("alice", { now: () => now });
  expect(await service.count("Events", open)).toBe(1);
  now = new Date("2026-06-01T09:00:06Z");
  expect(await service.count("Events", open)).toBe(0);

  const linked = query(1, {
    relatedModules: [{ module: "Tasks", presence: "without", criteria: [] }],
  });
  let readable = true;
  const ruled = serviceFor("alice", { canReadRecord: () => readable });
  expect(await ruled.count("Leads", linked)).toBe(35);
  readable = false;
  expect(await ruled.count("Leads", linked)).toBe(0);
});

/** Counts how often a write goes through all rows of a collection that holds these records. */
const passes = () => {
  let count = 0;
  for (const { prototype } of [Map, VersionedMap] as { prototype: Map<unknown, unknown> }[])
    for (const name of ["values", "keys", "entries"] as const) {
      const own = prototype[name];
      vi.spyOn(prototype, name).mockImplementation(function (this: Map<unknown, unknown>) {
        // Not the map of the modules.
        if (this.size >= 30 && !this.has("Leads")) count++;
        return own.call(this) as never;
      });
    }
  return () => count;
};

it("deletes one after another without going through the module or the recycle bin each time", async () => {
  const service = serviceFor();
  const leads = (await service.list("Leads", query(1, { perPage: 30 }))).records;
  const tasks = await Promise.all(
    leads.map(({ id }) =>
      service.create("Tasks", { Subject: "Goes along", Who_Id: { module: "Leads", id } }),
    ),
  );
  const count = passes();
  const costs: number[] = [];
  await service.atomically(async () => {
    for (const { id } of leads) {
      const before = count();
      await service.delete("Leads", [id]);
      costs.push(count() - before);
    }
  });
  // The first one makes the indexes.
  expect(costs.slice(1)).toEqual(costs.slice(1).map(() => 0));
  expect((await service.recycleBin.list({ perPage: 200 })).entries).toHaveLength(leads.length);
  for (const { id } of tasks)
    await expect(service.get("Tasks", id)).rejects.toMatchObject({ code: "not_found" });
});

it("merges without rewriting the records that name none of the merged ones", async () => {
  const service = serviceFor();
  const [master, duplicate, other] = (await service.list("Leads", query(1))).records;
  if (!master || !duplicate || !other) throw new Error("No leads.");
  const { id: task } = await service.create("Tasks", {
    Subject: "Moves",
    Who_Id: { module: "Leads", id: duplicate.id },
  });
  await service.create("Tasks", { Subject: "Stays", Who_Id: { module: "Leads", id: other.id } });
  const rows = () =>
    new Map(
      ["Leads", "Tasks"].flatMap((module) => [
        ...(loadedStore(ORG)?.modules.get(module)?.records ?? []),
      ]),
    );
  const before = rows();
  await service.merge("Leads", { masterId: master.id, duplicateIds: [duplicate.id], values: {} });
  const after = rows();
  expect([...before].filter(([id, row]) => after.get(id) !== row).map(([id]) => id)).toEqual(
    expect.arrayContaining([duplicate.id, task]),
  );
  expect([...before].filter(([id, row]) => after.get(id) !== row).length).toBeLessThanOrEqual(3);
  expect((await service.get("Tasks", task)).fields.Who_Id).toMatchObject({ id: master.id });
});
