import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConflictError, ForbiddenError } from "../errors";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { loadedStore } from "../records/fixture/open-store";
import type { OrgContext } from "../tenancy/types";
import { serializeCsv } from "./csv";
import { createTransferService } from "./service";
import type { ImportSettings, TransferDependencies } from "./types";

const EXISTING = 6_000;
afterEach(() => vi.restoreAllMocks());

const NAMES = { Contacts: "Last_Name", Leads: "Last_Name", Deals: "Deal_Name" } as const;
type Module = keyof typeof NAMES;
const required: Record<Module, RecordInput> = {
  Contacts: {},
  Leads: { Company: "Example" },
  Deals: { Stage: "Qualification", Closing_Date: "2027-01-01" },
};

/** People are recognized by their address, deals by their name. */
const address = (module: Module, name: string): RecordInput =>
  module === "Deals" ? {} : { Email: `${name.replace(" ", ".").toLowerCase()}@example.test` };

/** The engine as a second bundle holds it: its own classes on the stores of the first. */
async function secondCopy() {
  vi.resetModules();
  const { createFixtureRecordService: records } = await import("../records/fixture");
  const { createTransferService: transfers } = await import("./service");
  expect(records).not.toBe(createFixtureRecordService);
  return { records, transfers };
}

/** An organization whose module holds `EXISTING` more records, named `Old 0`, `Old 1`, ... */
async function organization(
  module: Module = "Contacts",
  options: Partial<TransferDependencies> = {},
  engine = { records: createFixtureRecordService, transfers: createTransferService },
) {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "scale",
    orgName: "Example",
    userId: "importer",
    role: "admin",
  };
  const name = NAMES[module];
  const records = createFixtureRecordService(ctx);
  const account = await records.create("Accounts", { Account_Name: "Only account" });
  const link: RecordInput =
    module === "Deals" ? { Account_Name: { module: "Accounts", id: account.id } } : {};
  const { id: model } = await records.create(module, {
    ...required[module],
    ...link,
    [name]: "Model",
  });
  const store = loadedStore(ctx.orgId);
  const state = store?.modules.get(module);
  const stored = state?.records.get(model);
  if (!store || !state || !stored) throw new Error("The module is missing.");
  const rows = new Map(state.records);
  let nextId = state.nextId;
  for (let i = 0; i < EXISTING; i++) {
    const id = String(nextId++);
    const own = { [name]: `Old ${i}`, ...address(module, `Old ${i}`) };
    rows.set(id, { id, fields: { ...stored.fields, id, ...own } });
  }
  store.modules = new Map(store.modules).set(module, { ...state, records: rows, nextId });
  const { records: service, transfers: create } = engine;
  const transfers = create({
    records: (context) => service(context),
    authorize: async () => {},
    listActors: async () => [{ id: ctx.userId, name: "Importer" }],
    ...options,
  });
  const start = async (names: readonly string[], mode: ImportSettings["mode"] = "add") => {
    const headers = [
      name,
      ...Object.keys(required[module]),
      ...Object.keys(address(module, name)),
      ...(module === "Deals" ? ["Account_Name"] : []),
    ];
    const fixed = Object.values(required[module]).map(String);
    const links = module === "Deals" ? ["Only account"] : [];
    const { uploadId } = await transfers.previewImport(ctx, module, {
      name: "example.csv",
      bytes: new TextEncoder().encode(
        serializeCsv(
          headers,
          names.map((item) => [
            item,
            ...fixed,
            ...Object.values(address(module, item)).map(String),
            ...links,
          ]),
        ),
      ),
      charset: "UTF-8",
    });
    return () =>
      transfers.runImport(ctx, module, uploadId, {
        mode,
        ignoreEmptyOnUpdate: false,
        mapping: headers.map((field, column) => ({ field, column })),
        defaults: [],
        ...(module === "Deals" ? { matchField: name } : {}),
      });
  };
  const visible = async () => {
    const other = createFixtureRecordService({ ...ctx, userId: "reader" });
    const [view] = await other.listViews(module);
    return other.count(module, { viewId: view?.id ?? "" });
  };
  return { ctx, records, transfers, start, visible };
}
const names = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix} ${i}`);

/** How many entries of maps `work` walks through: a scan of the module counts all its records. */
async function walked(work: () => Promise<unknown>): Promise<number> {
  let entries = 0;
  const { prototype } = Map;
  const real = { entries: prototype.entries, keys: prototype.keys, values: prototype.values };
  const iterator = prototype[Symbol.iterator];
  const counting = <T>(walk: () => T) =>
    function (this: Map<unknown, unknown>): T {
      entries += this.size;
      return walk.call(this);
    };
  Object.assign(prototype, {
    entries: counting(real.entries),
    keys: counting(real.keys),
    values: counting(real.values),
    [Symbol.iterator]: counting(iterator),
  });
  try {
    await work();
  } finally {
    Object.assign(prototype, { ...real, [Symbol.iterator]: iterator });
  }
  return entries;
}

/** Makes every look at the clock a turn's end, so that an import yields after each row. */
function endTurnsAtOnce() {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => {
    now += 1_000;
    return now;
  });
}
/** Longer than any import, so that it is stored in one part. */
const ONE_PART = { partMs: 1e12, sharedPartMs: 1e12 };
/** With `endTurnsAtOnce` every row ends its part, as on a machine that is slow enough. */
const PART_PER_ROW = { partMs: 1, sharedPartMs: 1 };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("the size of an import", () => {
  it.each([
    ["Contacts", "add"],
    ["Contacts", "update"],
    ["Contacts", "both"],
    ["Leads", "both"],
    ["Deals", "both"],
  ] as const)("costs the same for every row of %s (%s)", async (module, mode) => {
    const cost = async (rows: number) => {
      const { start } = await organization(module);
      const half = mode === "both" ? rows / 2 : mode === "update" ? rows : 0;
      const run = await start([...names("Old", half), ...names("New", rows - half)], mode);
      let job: Awaited<ReturnType<typeof run>> | undefined;
      const entries = await walked(async () => {
        job = await run();
      });
      expect(job?.counts).toMatchObject({ created: rows - half, updated: half, errors: 0 });
      return entries;
    };
    const [few, many] = [await cost(50), await cost(150)];
    // One walk through the module per row would be 6,000 entries and more.
    expect((many - few) / 100).toBeLessThan(EXISTING / 2);
  });

  it.each(["Contacts", "Deals"] as const)(
    "costs the same when another bundle than the store's imports %s",
    async (module) => {
      const engine = await secondCopy();
      const cost = async (rows: number) => {
        const { start, visible } = await organization(module, {}, engine);
        const before = await visible();
        const run = await start([...names("Old", rows / 2), ...names("New", rows / 2)], "both");
        const entries = await walked(async () => {
          expect((await run()).counts).toMatchObject({
            ...{ created: rows / 2, updated: rows / 2, errors: 0 },
          });
        });
        expect(await visible()).toBe(before + rows / 2);
        return entries;
      };
      const [few, many] = [await cost(50), await cost(150)];
      expect((many - few) / 100).toBeLessThan(EXISTING / 2);
    },
  );

  it("does not grow with the records when it is undone", async () => {
    const cost = async (rows: number) => {
      const { ctx, start, transfers, visible } = await organization();
      const before = await visible();
      const job = await (await start(names("New", rows)))();
      const entries = await walked(async () => {
        const { imported, fingerprint } = await transfers.previewUndo(ctx, job.id);
        expect(imported).toBe(rows);
        await transfers.undoImport(ctx, job.id, fingerprint);
      });
      expect(await visible()).toBe(before);
      return entries;
    };
    const [few, many] = [await cost(20), await cost(60)];
    expect((many - few) / 40).toBeLessThan(EXISTING / 2);
  });
});

describe("while a part of an import runs", () => {
  it("lets other requests in, and shows them none of it until it is complete", async () => {
    const { ctx, start, visible, records } = await organization("Contacts", { limits: ONE_PART });
    const before = await visible();
    const run = await start(names("New", 40));
    endTurnsAtOnce();
    let done = false;
    const job = run().finally(() => {
      done = true;
    });
    let turns = 0;
    const seen = new Set<number>();
    const other = createFixtureRecordService({ ...ctx, userId: "writer" });
    let saved: { id: string; done: boolean } | undefined;
    let taken: Promise<unknown> | undefined;
    while (!done) {
      await turn();
      const count = await visible();
      if (done) break;
      turns++;
      seen.add(count);
      if (turns !== 5) continue;
      void other.create("Contacts", { Last_Name: "Saved" }).then(({ id }) => {
        saved = { id, done };
      });
      // The address of a row that is still to come: checked against the complete import.
      taken = other
        .create("Contacts", { Last_Name: "Twin", ...address("Contacts", "New 39") })
        .then(
          () => undefined,
          (error: unknown) => error,
        );
    }
    expect(turns).toBeGreaterThan(20);
    expect([...seen]).toEqual([before]);
    expect((await job).counts).toMatchObject({ created: 40, errors: 0 });
    await vi.waitFor(() => expect(saved).toBeDefined());
    // The save waited, and neither of the two was lost.
    expect(saved?.done).toBe(true);
    expect(await taken).toBeInstanceOf(ConflictError);
    expect(await visible()).toBe(before + 41);
    expect(await records.get("Contacts", saved?.id ?? "")).toMatchObject({
      fields: { Last_Name: "Saved" },
    });
  });

  it("keeps no row of a failed one, and every save that waited for it", async () => {
    let rows = 0;
    const { ctx, start, visible, records } = await organization("Contacts", {
      limits: ONE_PART,
      authorize: async () => {
        if (++rows > 20) throw new Error("connection lost");
      },
    });
    const before = await visible();
    const run = await start(names("New", 40));
    endTurnsAtOnce();
    const job = run();
    const failed = expect(job).rejects.toThrow("connection lost");
    await turn();
    await turn();
    const saved = createFixtureRecordService({ ...ctx, userId: "writer" }).create("Contacts", {
      Last_Name: "Meanwhile",
    });
    await failed;
    const { id } = await saved;
    expect(await visible()).toBe(before + 1);
    expect((await records.history.list("Contacts", id, { perPage: 10 })).events).toHaveLength(1);
  });

  it("stops the rows of somebody who loses the right to import", async () => {
    let allowed = true;
    const { start, visible } = await organization("Contacts", {
      authorize: async () => {
        if (!allowed) throw new ForbiddenError();
      },
    });
    const before = await visible();
    const run = await start(names("New", 40));
    endTurnsAtOnce();
    const job = run();
    for (let i = 0; i < 5; i++) await turn();
    allowed = false;
    const { counts, rows } = await job;
    expect(counts.created).toBeLessThan(40);
    expect(counts.errors).toBe(40 - counts.created);
    expect(rows.at(-1)).toMatchObject({ outcome: "error", code: "permission_denied" });
    expect(await visible()).toBe(before + counts.created);
  });
});

describe("an import in several parts", () => {
  it("gives a save its turn between two parts, and takes the rest as it is then", async () => {
    const { ctx, start, visible } = await organization();
    const before = await visible();
    const run = await start(names("New", 40));
    // Every look at the clock ends a turn and, while somebody waits, a part.
    endTurnsAtOnce();
    let done = false;
    const job = run().finally(() => {
      done = true;
    });
    for (let i = 0; i < 5; i++) await turn();
    // The address of the last row: the import meets it as a record that is there already.
    await createFixtureRecordService({ ...ctx, userId: "writer" }).create("Contacts", {
      Last_Name: "Twin",
      ...address("Contacts", "New 39"),
    });
    expect(done).toBe(false);
    const { counts, rows, status } = await job;
    expect(counts).toEqual({ created: 39, updated: 0, skipped: 1, errors: 0 });
    expect(rows).toEqual([{ row: 41, outcome: "skipped", code: "already_exists", field: "Email" }]);
    expect(status).toBe("completed_with_errors");
    expect(await visible()).toBe(before + 40);
  });

  it("looks for a linked record again that was merged between two parts", async () => {
    const { ctx, start, records } = await organization("Deals");
    const twin = await records.create("Accounts", { Account_Name: "Only  account" });
    const run = await start(names("New", 40));
    endTurnsAtOnce();
    const job = run();
    for (let i = 0; i < 5; i++) await turn();
    const writer = createFixtureRecordService({ ...ctx, userId: "writer" });
    const all = await writer.list("Accounts", { viewId: "all-accounts", page: 1, perPage: 100 });
    const old = all.records.find(({ fields }) => fields.Account_Name === "Only account");
    await writer.merge("Accounts", {
      ...{ masterId: twin.id, duplicateIds: [String(old?.id)] },
      values: { Account_Name: "Only account" },
    });
    expect((await job).counts).toEqual({ created: 40, updated: 0, skipped: 0, errors: 0 });
    const { records: deals } = await records.list("Deals", {
      ...{ viewId: "all-deals", page: 1, perPage: 100 },
      filters: { field: "Deal_Name", comparator: "starts_with", value: "New " },
    });
    expect(deals.map(({ fields }) => (fields.Account_Name as { id: string }).id)).toEqual(
      Array(40).fill(twin.id),
    );
  });

  it("ends with the same records and the same answer as in one part", async () => {
    const file = [...names("New", 6), "Old 3", ...names("New", 3), "", ...names("Late", 4)];
    const result = async (limits: typeof ONE_PART) => {
      const { ctx, start, transfers, records } = await organization("Contacts", { limits });
      const run = await start(file, "both");
      endTurnsAtOnce();
      const { id, createdBy: _by, createdAt: _at, ...job } = await run();
      vi.restoreAllMocks();
      const refused = job.refusedKept ? await transfers.refusedRows(ctx, id) : undefined;
      const { records: found } = await records.list("Contacts", {
        ...{ viewId: "all-contacts", page: 1, perPage: 30 },
        sort: { field: "id", order: "desc" },
      });
      await transfers.undoImport(ctx, id);
      const left = await records.count("Contacts", { viewId: "all-contacts" });
      return { job, refused, left, names: found.map(({ fields }) => fields.Last_Name) };
    };
    const whole = await result(ONE_PART);
    expect(whole.job.counts).toMatchObject({ created: 10, updated: 1 });
    expect(whole.refused?.rows.length).toBeGreaterThan(2);
    expect(await result(PART_PER_ROW)).toEqual(whole);
  });
});

it("imports 5,000 quotes with four lines each within the per-record budget", async () => {
  async function prepare(count: number, withLines: boolean) {
    const ctx: OrgContext = {
      orgId: randomUUID(),
      orgSlug: "quote-scale",
      orgName: "Example",
      userId: "importer",
      role: "admin",
    };
    const records = createFixtureRecordService(ctx);
    const product = await records.create("Products", { Product_Name: "Part", Unit_Price: 5 });
    const account = await records.create("Accounts", { Account_Name: "Example account" });
    const transfers = createTransferService({
      records: () => records,
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Importer" }],
    });
    const subjects = names("Scale Import", count);
    const main = await transfers.previewImport(ctx, "Quotes", {
      name: "quotes.csv",
      charset: "UTF-8",
      bytes: new TextEncoder().encode(
        serializeCsv(
          ["Subject", "Account Name"],
          subjects.map((subject) => [subject, account.id]),
        ),
      ),
    });
    const lines = withLines
      ? await transfers.previewImport(ctx, "Quotes", {
          name: "lines.csv",
          charset: "UTF-8",
          dependentField: "Quoted_Items",
          bytes: new TextEncoder().encode(
            serializeCsv(
              ["Parent ID", "Product Name", "Quantity", "List Price"],
              subjects.flatMap((subject) =>
                [1, 2, 3, 4].map((quantity) => [subject, product.id, String(quantity), "5"]),
              ),
            ),
          ),
        })
      : undefined;
    return async () => {
      const began = performance.now();
      const job = await transfers.runImport(ctx, "Quotes", main.uploadId, {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: main.suggestedMapping,
        defaults: [],
        ...(lines
          ? {
              dependents: [
                {
                  uploadId: lines.uploadId,
                  mainColumn: 0,
                  parentColumn: 0,
                  mapping: lines.suggestedMapping,
                },
              ],
            }
          : {}),
      });
      const perRecord = (performance.now() - began) / job.counts.created;
      expect(job.counts).toMatchObject({ created: count, errors: 0, skipped: 0 });
      const {
        records: [last],
      } = await records.list("Quotes", {
        viewId: "all-quotes",
        page: 1,
        perPage: 100,
        filters: { field: "Subject", comparator: "equal", value: subjects.at(-1) ?? "" },
      });
      expect(last?.fields.Grand_Total).toBe(withLines ? 50 : 0);
      return perRecord;
    };
  }
  await (await prepare(200, false))();
  await (await prepare(200, true))();
  // A busy machine slows single runs down: the better of two pairs measured side by side counts.
  const ratios: number[] = [];
  for (let pair = 0; pair < 2; pair++) {
    const baseline = await prepare(5_000, false);
    const withLines = await prepare(5_000, true);
    const ordinaryCost = await baseline();
    const ratio = (await withLines()) / ordinaryCost;
    ratios.push(ratio);
    if (ratio <= 4 / 3) break;
  }
  expect(Math.min(...ratios)).toBeLessThanOrEqual(4 / 3);
}, 45_000);

// How many parts there are must not depend on the speed of the machine. The first row of a part
// asks again what a name stands for (13 modules here), but the names are not read again.
const SPLITS = [
  ["one part", ONE_PART, 150],
  ["a part for each row", PART_PER_ROW, 180],
] as const;
it.each(SPLITS)("finds one among very many of the same name in %s", async (_, limits, most) => {
  const many = 50_000;
  const calls: string[] = [];
  const counted = (context: OrgContext) => {
    const service = createFixtureRecordService(context);
    const { get, list } = service;
    service.get = (...input) => {
      calls.push("get");
      return get(...input);
    };
    service.list = (...input) => {
      calls.push("list");
      return list(...input);
    };
    return service;
  };
  const options = { records: counted, limits };
  const { ctx, records, transfers } = await organization("Contacts", options);
  const wanted = await records.create("Accounts", { Account_Name: "Wanted" });
  const person = await records.create("Contacts", {
    ...{ First_Name: "Ada", Last_Name: "Same" },
    Account_Name: { module: "Accounts", id: wanted.id },
  });
  const store = loadedStore(ctx.orgId);
  const state = store?.modules.get("Contacts");
  const stored = state?.records.get(person.id);
  if (!store || !state || !stored) throw new Error("The module is missing.");
  const rows = new Map(state.records);
  const account = { module: "Accounts", id: "1" };
  for (let i = 0; i < many; i++) {
    const id = String(900_000_000 + i);
    rows.set(id, { id, fields: { ...stored.fields, id, Account_Name: account } });
  }
  store.modules = new Map(store.modules).set("Contacts", { ...state, records: rows });
  const names = ["Ada Same", "Mr. Ada Same", "ADA  SAME"];
  const file = serializeCsv(
    ["Subject", "What_Id", "Who_Id"],
    names.map((name) => [name, "Wanted", name]),
  );
  const preview = await transfers.previewImport(ctx, "Tasks", {
    name: "tasks.csv",
    bytes: new TextEncoder().encode(file),
    charset: "UTF-8",
  });
  calls.length = 0;
  endTurnsAtOnce();
  const job = await transfers.runImport(ctx, "Tasks", preview.uploadId, {
    ...{ mode: "add", ignoreEmptyOnUpdate: false, defaults: [] },
    mapping: preview.suggestedMapping,
  });
  expect(job.rows).toEqual([]);
  const view = (await records.listViews("Tasks")).find((item) => item.isDefault);
  const tasks = await records.list("Tasks", { viewId: view?.id ?? "", page: 1, perPage: 10 });
  const linked = tasks.records.filter(({ fields }) => names.includes(String(fields.Subject)));
  expect(linked.map(({ fields }) => fields.Who_Id)).toMatchObject(
    names.map(() => ({ id: person.id })),
  );
  expect(calls.filter((call) => call === "get").length).toBeLessThan(50);
  // One read of the names, 500 of them at a time, and a few questions.
  expect(calls.filter((call) => call === "list").length).toBeLessThan(most);
});
