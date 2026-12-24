import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Criteria, FieldValue, ListQuery, RecordData } from "../contract";
import { installSharerAccess } from "../sharer-access";
import { createFixtureRecordService } from "./index";
import { onceForLink } from "./list-query";
import { listOrganization, MODULES, VIEWERS } from "./list-query-cases";
import { loadedStore, readyStore } from "./open-store";

let counter = 0;
let orgId = "";
beforeEach(() => {
  orgId = `org-list-query-${++counter}`;
});
afterEach(() => installSharerAccess(undefined));

const PAGE = 10;
/**
 * Conditions that no record fits: one asks for what is not stored with the record, the other for
 * more than its own field. Beside them, in an "or", no index, no stored value and no part of a
 * record can answer the rest: every record is read as a whole and compared.
 */
const NEVER: Criteria[] = [
  { field: "Tag", comparator: "equal", value: "~never~" },
  {
    groupOperator: "and",
    group: (["greater_than", "less_than"] as const).map((comparator) => ({
      ...{ field: "Created_Time", comparator, value: { token: "CURRENTTIME" } },
    })),
  },
];
const readingAll = (criteria: Criteria): Criteria => ({
  groupOperator: "or",
  group: [criteria, ...NEVER],
});

describe("a list that reads only what it needs", () => {
  it.each([1, 2])(
    "answers every viewer as if it had read every record (%i)",
    async (seed) => {
      const org = await listOrganization(orgId, createFixtureRecordService, { size: 60, seed });
      let found = 0;
      const compare = async (rounds: number) => {
        for (const viewer of VIEWERS)
          for (const module of MODULES)
            for (let round = 0; round < rounds; round++) {
              // The view filters by itself, and by what the viewer may not know of.
              const criteria = org.criteria(module);
              const [view, whole] = [criteria, readingAll(criteria)].map((one) =>
                org.admin.createView(module, {
                  ...{ name: `V${counter++}`, columns: [org.nameOf(module)], sort: null },
                  ...{ criteria: one, sharing: { access: "everyone", userIds: [], roleIds: [] } },
                }),
              );
              const { filters = org.criteria(module), ...query } = org.question(module);
              const answers = [
                { viewId: (await view)?.id ?? "", filters },
                { viewId: (await whole)?.id ?? "", filters: readingAll(filters) },
              ].map(async (part) => {
                const list = (service: typeof org.admin, page: number) =>
                  service.list(module, { ...query, ...part, page, perPage: PAGE });
                const service = org.as(viewer);
                const pages = [];
                for (const page of [1, 2, 3]) pages.push(await list(service, page));
                // A page that nobody read the others for is the same page.
                expect(await list(org.as(viewer), 2)).toEqual(pages[1]);
                const rows: RecordData[] = [];
                const opened = await org.as(viewer).openView(module, { ...query, ...part });
                for await (const row of opened) rows.push(row);
                const count = await org.as(viewer).count(module, { ...query, ...part });
                expect(rows).toHaveLength(count);
                const groups = await org
                  .as(viewer)
                  .summarize(module, { ...query, ...part, groupBy: "Owner" });
                return { pages, rows, count, groups };
              });
              const [short, long] = await Promise.all(
                answers.map((answer) =>
                  answer.catch((error: { code?: string }) => ({ refused: error.code, count: 0 })),
                ),
              );
              expect(short, `${viewer} ${module} ${JSON.stringify(filters)}`).toEqual(long);
              if (short?.count) found++;
            }
      };
      await compare(1);
      const live = org.store.modules.get("Contacts")?.records;
      const contacts = (org.ids.Contacts as string[]).filter((id) => live?.has(id));
      for (const [index, id] of contacts.slice(0, 12).entries()) {
        if (index % 4) await org.admin.update("Contacts", id, { Last_Name: `Işık ${index % 3}` });
        else await org.admin.delete("Contacts", [id]);
      }
      await compare(1);
      expect(found).toBeGreaterThan(20);
      // Thousands of answers: a slow computer needs more than the usual time.
    },
    30_000,
  );
});

describe("the rows of a list", () => {
  it("are the records that the viewer can open, for every viewer", async () => {
    const org = await listOrganization(orgId, createFixtureRecordService, { size: 40 });
    let closed = 0;
    for (const viewer of VIEWERS)
      for (const module of MODULES) {
        // A view that filters nothing: the ready ones leave converted leads out.
        const view = await org.admin.createView(module, {
          ...{ name: `V${counter++}`, columns: [org.nameOf(module)], sort: null, criteria: null },
          sharing: { access: "everyone", userIds: [], roleIds: [] },
        });
        const open = async (id: string) =>
          org
            .as(viewer)
            .get(module, id)
            .then(
              () => [id],
              () => [],
            );
        const ids = [...(org.store.modules.get(module)?.records.keys() ?? [])];
        const opened = (await Promise.all(ids.map(open))).flat();
        const listed: string[] = [];
        const everything = { viewId: view.id };
        for await (const row of await org.as(viewer).openView(module, everything))
          listed.push(row.id);
        expect(listed.sort(), `${viewer} ${module}`).toEqual(opened.sort());
        expect(await org.as(viewer).count(module, everything)).toBe(opened.length);
        closed += ids.length - opened.length;
      }
    expect(closed).toBeGreaterThan(100);
  });
});

describe("some fields of all records", () => {
  it("are the same as when every field is read, for every viewer", async () => {
    const org = await listOrganization(orgId, createFixtureRecordService, { size: 40, seed: 3 });
    let compared = 0;
    for (const viewer of VIEWERS)
      for (const module of MODULES) {
        const service = org.as(viewer);
        // A team module does not exist for the others.
        const metadata = await service.getModule(module).catch(() => undefined);
        if (!metadata) continue;
        compared++;
        const fields = metadata.fields.map(({ apiName }) => apiName);
        const whole = await service.readAll(module, { fields });
        // Each field alone, and all that charts most often take together.
        for (const names of [...fields.map((name) => [name]), fields.slice(0, 8)]) {
          const rows = await org.as(viewer).readAll(module, { fields: names });
          expect(rows, `${viewer} ${module} ${names}`).toEqual(
            whole.map(({ id, fields }) => ({
              id,
              fields: Object.fromEntries(names.map((name) => [name, fields[name]])),
            })),
          );
        }
      }
    expect(compared).toBeGreaterThan((VIEWERS.length * MODULES.length) / 2);
  });
});

/** `count` contacts that note when somebody looks into them or reads them as a whole. */
async function watched(count: number) {
  const ctx = { orgId, orgSlug: "s", orgName: "S", userId: "alice", role: "admin" as const };
  const make = () => createFixtureRecordService(ctx);
  const viewId = (await make().listViews("Contacts")).find((view) => view.isDefault)?.id ?? "";
  const store = readyStore(ctx, () => new Date());
  const [first] = store?.modules.get("Contacts")?.records.values() ?? [];
  const [account] = store?.modules.get("Accounts")?.records.keys() ?? [];
  if (!store || !first || !account) throw new Error("No samples.");
  const looked = new Set<string>();
  const read = new Set<string>();
  const records = new Map<string, RecordData>();
  for (let index = 0; index < count; index++) {
    const id = String(80_000_000_000_000 + index);
    const link = { module: "Accounts", id: index % 100 ? account : "1" };
    const fields = {
      ...first.fields,
      ...{ id, Last_Name: `Row ${index}`, Email: `row${index}@example.test`, Phone: `${index}` },
      get Account_Name() {
        read.add(id);
        return link;
      },
    };
    records.set(id, {
      id,
      get fields() {
        looked.add(id);
        return fields;
      },
    });
  }
  const contacts = store.modules.get("Contacts");
  if (!contacts) throw new Error("No contacts.");
  store.modules = new Map(store.modules).set("Contacts", { ...contacts, records });
  type Service = ReturnType<typeof make>;
  const work = async (
    query: Partial<ListQuery>,
    kind: "list" | "count" | ((service: Service, query: ListQuery) => Promise<number>) = "list",
  ) => {
    looked.clear();
    read.clear();
    const asked = { viewId, page: 1, perPage: PAGE, ...query };
    const service = make();
    const answer =
      typeof kind === "function"
        ? await kind(service, asked)
        : kind === "list"
          ? (await service.list("Contacts", asked)).records.length
          : await service.count("Contacts", asked);
    return { answer, looked: looked.size, read: read.size };
  };
  return { work, make, viewId, ids: [...records.keys()] };
}

describe("the work of a list", () => {
  const equal = (field: string, value: string): Criteria => ({ field, comparator: "equal", value });

  it("does not grow with the module when one value is asked for", async () => {
    const seen: unknown[] = [];
    for (const count of [300, 3_000]) {
      const { work, make, ids } = await watched(count);
      const asked: Criteria[] = [
        equal("Email", "ROW42@example.test"),
        equal("Email", "nobody@example.test"),
        equal("Phone", "42"),
        equal("Last_Name", "Row 42"),
        {
          groupOperator: "and",
          group: [{ field: "Phone", comparator: "contains", value: "4" }, equal("Phone", "42")],
        },
        { groupOperator: "or", group: [equal("Phone", "42"), equal("Email", "row7@example.test")] },
      ];
      const works = async () => {
        const all = [];
        for (const filters of asked)
          all.push(await work({ filters }), await work({ filters }, "count"));
        return all;
      };
      // The first question of its kind makes the index.
      await works();
      const quiet = await works();
      await make().update("Contacts", ids[7] as string, { Phone: "42" });
      const written = await works();
      expect(Math.max(...[...quiet, ...written].map(({ looked }) => looked))).toBeLessThan(8);
      expect(quiet.map(({ answer }) => answer)).toEqual([1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2]);
      expect(written.map(({ answer }) => answer)).toEqual([1, 1, 0, 0, 2, 2, 1, 1, 2, 2, 2, 2]);
      seen.push([quiet, written]);
      loadedStore(orgId)?.modules.clear();
      orgId = `${orgId}-more`;
    }
    expect(seen[1]).toEqual(seen[0]);
  });

  it("looks at the records of one linked record only", async () => {
    const { work } = await watched(3_000);
    const filters = equal("Account_Name", "1");
    await work({ filters }, "count");
    const { looked } = await work({ filters }, "count");
    expect(looked).toBeLessThanOrEqual(30);
  });

  it("reads the records of the page as a whole and no others", async () => {
    const { work } = await watched(3_000);
    const contains: Criteria = { field: "Last_Name", comparator: "contains", value: "1" };
    for (const query of [
      {},
      { page: 3 },
      { sort: { field: "Last_Name", order: "asc" as const } },
      { filters: contains },
    ])
      expect(await work(query)).toMatchObject({ answer: PAGE, read: PAGE });
    expect(await work({ filters: contains }, "count")).toMatchObject({ read: 0 });
  });

  it("works nothing out for a chart that it does not show", async () => {
    const { work, make } = await watched(3_000);
    await work({});
    const { read } = await work({}, async (service, query) => {
      await service.readAll("Contacts", { fields: ["Last_Name", "Phone"] });
      await service.summarize("Contacts", { ...query, groupBy: "Lead_Source" });
      return 0;
    });
    expect(read).toBe(0);
    expect(await make().readAll("Contacts", { fields: ["Last_Name"] })).toHaveLength(3_000);
  });

  it("names a linked record once for all that link to it when they are sorted by it", async () => {
    const { make, viewId } = await watched(3_000);
    const accounts = loadedStore(orgId)?.modules.get("Accounts")?.records;
    if (!accounts) throw new Error("No accounts.");
    const asked = vi.spyOn(accounts, "get");
    const sort = { field: "Account_Name", order: "asc" as const };
    const list = await make().list("Contacts", { viewId, page: 1, perPage: PAGE, sort });
    expect(list.records).toHaveLength(PAGE);
    // A few for the link itself and for the rows of the page, none for the other thousands.
    expect(asked.mock.calls.length).toBeLessThan(100);
  });
});

it("a link is read once for all records that hold it, and other values each time", () => {
  const read = vi.fn((stored: RecordData) => ({ id: stored.id, fields: { ...stored.fields } }));
  const once = onceForLink("Of", read);
  const of = (id: string, value: FieldValue): RecordData => ({ id, fields: { Of: value } });
  const link = (module: string, id: string) => ({ module, id });
  const rows = [
    of("1", link("Accounts", "7")),
    of("2", link("Accounts", "7")),
    of("3", link("Contacts", "7")),
    of("4", null),
    of("5", null),
  ];
  expect(rows.map(once)).toEqual(rows);
  expect(read.mock.calls.map(([{ id }]) => id)).toEqual(["1", "3", "4", "5"]);
});
