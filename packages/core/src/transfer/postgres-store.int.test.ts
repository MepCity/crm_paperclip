import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { ApprovalService } from "../approvals/service";
import { createFixtureRecordService, openRecordStore } from "../records/fixture";
import { forgetRecordStoresForTests, loadedStore } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { subformRows } from "../records/subform";
import { type RecordWriteObserver, WriteObserverFailure } from "../records/write-observer";
import { type OrgContext, withOrg } from "../tenancy";
import { addTestMember, createTestOrganization } from "../testing";
import { createDiskExportFiles } from "./disk-export-files";
import { createPostgresTransferStore, forgetInTransfers } from "./postgres-store";
import { createTransferService, TRANSFER_LEASE_MS } from "./service";
import { ImportTakenOverError, type TransferStore } from "./store";
import { describeTransferStoreContract } from "./store-contract-suite";
import type { ImportJob, TransferDependencies } from "./types";
import { serializeXlsx } from "./xlsx";

let db: Database;
let admin: pg.Client;
let root: string;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
  root = await mkdtemp(path.join(tmpdir(), "exports-"));
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
  await admin?.end();
  await rm(root, { recursive: true, force: true });
});

describeTransferStoreContract("postgres", async () => {
  const { ctx } = await createTestOrganization();
  return { store: createPostgresTransferStore(), org: ctx, userId: ctx.userId };
});

/** The service of a server that has just started: nothing is left of the memory of the last one. */
function start(
  change: Partial<TransferStore> = {},
  now?: () => Date,
  { observer, ...more }: Partial<TransferDependencies> & { observer?: RecordWriteObserver } = {},
) {
  forgetRecordStoresForTests();
  return createTransferService({
    records: (ctx) =>
      createFixtureRecordService(ctx, observer ? { writeObserver: observer } : undefined),
    authorize: async () => {},
    listActors: async (ctx) => [{ id: ctx.userId, name: "Example User" }],
    store: { ...createPostgresTransferStore(), ...change },
    files: createDiskExportFiles(root),
    ...(now ? { now } : {}),
    ...more,
  });
}
type Service = ReturnType<typeof start>;
async function runImport(service: Service, ctx: OrgContext, names: string[]) {
  const upload = await service.previewImport(ctx, "Leads", {
    name: "leads.csv",
    bytes: new TextEncoder().encode(`Last Name,Company\n${names.map((n) => `${n},C\n`).join("")}`),
    charset: "UTF-8",
  });
  return service.runImport(ctx, "Leads", upload.uploadId, {
    mode: "add",
    ignoreEmptyOnUpdate: false,
    mapping: [
      { column: 0, field: "Last_Name" },
      { column: 1, field: "Company" },
    ],
    defaults: [],
  });
}
const leads = async (ctx: OrgContext) =>
  (
    await createFixtureRecordService(ctx).list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 100,
    })
  ).records.length;

describe("a restart", () => {
  it("keeps the history, the file and the undo of an import", async () => {
    const { ctx } = await createTestOrganization();
    let service = start();
    const job = await runImport(service, ctx, ["Ada", "Can", "Ece"]);
    expect(job).toMatchObject({ status: "completed", undoable: true });
    const exported = await service.runExport(ctx, {
      module: "Leads",
      fields: { include: ["Last_Name"] },
    });
    expect(exported).toMatchObject({ rowCount: 3, file: "stored" });

    service = start();
    expect(await service.listImports(ctx)).toEqual([job]);
    expect(await service.listExports(ctx)).toEqual([exported]);
    const file = await service.downloadExport(ctx, exported.id);
    expect(await new Response(file.body).text()).toContain("Ece");
    expect((await service.undoImport(ctx, job.id)).status).toBe("undone");
    expect(await leads(ctx)).toBe(0);

    service = start();
    expect(await service.listImports(ctx)).toMatchObject([{ status: "undone", undoable: false }]);
  });

  it("does not lose the need to confirm what an undo takes along", async () => {
    const { ctx } = await createTestOrganization();
    const job = await runImport(start(), ctx, ["Ada", "Can"]);
    const records = createFixtureRecordService(ctx);
    const [lead] = await records.readAll("Leads", { fields: ["id"] });
    const task = (Subject: string) =>
      records.create("Tasks", { Subject, Who_Id: { module: "Leads", id: lead?.id ?? "" } });
    await task("First");
    const shown = await start().previewUndo(ctx, job.id);
    expect(shown).toMatchObject({ imported: 2, related: [{ module: "Tasks", count: 1 }] });
    await createFixtureRecordService(ctx).create("Tasks", {
      Subject: "Second",
      Who_Id: { module: "Leads", id: lead?.id ?? "" },
    });
    for (const confirmed of [undefined, shown.fingerprint])
      await expect(start().undoImport(ctx, job.id, confirmed)).rejects.toMatchObject({
        code: "undo_unconfirmed",
      });
    forgetRecordStoresForTests();
    expect(await leads(ctx)).toBe(2);
    const again = await start().previewUndo(ctx, job.id);
    expect(again.related).toEqual([{ module: "Tasks", count: 2 }]);
    expect((await start().undoImport(ctx, job.id, again.fingerprint)).status).toBe("undone");
    forgetRecordStoresForTests();
    expect(await leads(ctx)).toBe(0);
  });

  it.each([
    ["before", { prepareImport: () => new Promise<void>(() => {}) }, "failed", 0],
    ["after", { completeImport: () => new Promise<void>(() => {}) }, "completed", 2],
  ] as const)(
    "settles an import that was cut off %s its records were stored",
    async (_name, change, status, stored) => {
      const { ctx } = await createTestOrganization();
      void runImport(start(change), ctx, ["Ada", "Can"]);
      const { rows } = await vi.waitFor(async () => {
        const found = await admin.query(
          `select id from transfer_imports where organization_id = $1
           and ($2 = 0 or exists (select from record_store_entries e
             where e.organization_id = $1 and e.kind = 'unit_mark'))`,
          [ctx.orgId, stored],
        );
        expect(found.rows).toHaveLength(1);
        return found;
      });
      const later = () => new Date(Date.now() + TRANSFER_LEASE_MS + 1000);
      const service = start({}, later);
      expect(await service.getImport(ctx, rows[0].id)).toMatchObject({
        status,
        undoable: stored > 0,
        counts: { created: stored },
        ...(stored ? {} : { code: "interrupted" }),
      });
      expect(await leads(ctx)).toBe(stored);
    },
  );
});

it("finds an import that stored its records after it was taken for dead, and then died", async () => {
  const { ctx } = await createTestOrganization();
  let store = () => {};
  const held = new Promise<void>((resolve) => {
    store = resolve;
  });
  let prepared = () => {};
  const ready = new Promise<void>((resolve) => {
    prepared = resolve;
  });
  const kept = createPostgresTransferStore();
  const slow = start({
    async prepareImport(...args) {
      await kept.prepareImport(...args);
      prepared();
      await held;
    },
    completeImport: () => new Promise<void>(() => {}),
  });
  void runImport(slow, ctx, ["Ada", "Can"]);
  await ready;
  const service = start({}, () => new Date(Date.now() + TRANSFER_LEASE_MS + 1000));
  expect(await service.listImports(ctx)).toMatchObject([{ status: "failed", undoable: false }]);
  store();
  await vi.waitFor(async () => expect(await leads(ctx)).toBe(2));
  expect(await service.listImports(ctx)).toMatchObject([
    { status: "completed", undoable: true, counts: { created: 2 } },
  ]);
});

describe("an import in several parts", () => {
  const PARTS = { limits: { partMs: 1, sharedPartMs: 1 } };
  const later = () => new Date(Date.now() + TRANSFER_LEASE_MS + 1000);
  const people = (count: number) => Array.from({ length: count }, (_, index) => `Person ${index}`);
  const stored = async (ctx: OrgContext) => {
    await openRecordStore(ctx);
    const records = loadedStore(ctx.orgId)?.modules.get("Leads")?.records.values() ?? [];
    return [...records].map(({ fields }) => String(fields.Last_Name));
  };
  const row = async (ctx: OrgContext) =>
    (await admin.query("select * from transfer_imports where organization_id = $1", [ctx.orgId]))
      .rows[0];
  /** A part takes this long at least, however fast the machine is. */
  const slowly = () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      now += 0.1;
      return now;
    });
    return () => clock.mockRestore();
  };
  /** Interrupts the write before its checkpoint commits and leaves the original lease in place. */
  function interruptPart(at: number, failure: Error): Partial<TransferStore> {
    const store = createPostgresTransferStore();
    return {
      async storePart(...args) {
        if (args[2].part === at) throw failure;
        await store.storePart(...args);
      },
      // Let the request finish while keeping recovery for the server that takes over the lease.
      async releaseImport() {},
    };
  }
  async function expectInterrupted(run: () => Promise<ImportJob>, failure: Error) {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(run()).rejects.toMatchObject({ code: "import_unconfirmed" });
      expect(log.mock.calls).toEqual([["The outcome of an import is unknown", failure]]);
    } finally {
      log.mockRestore();
    }
  }
  const settled = (service: Service, ctx: OrgContext, id: string) =>
    vi.waitFor(
      async () => {
        const job = await service.getImport(ctx, id);
        expect(job.status).not.toBe("running");
        return job;
      },
      { timeout: 10_000 },
    );

  it.each(["before", "after"] as const)(
    "goes on after a crash %s a part was stored, without losing or doubling a row",
    async (when) => {
      const { ctx } = await createTestOrganization();
      onTestFinished(slowly());
      const names = people(60);
      // One row that cannot be taken in the first part, and one near the end.
      names[1] = "";
      names[55] = "";
      const failure = new Error("The import stopped while storing a part");
      const first = start(interruptPart(when === "before" ? 3 : 4, failure), undefined, PARTS);
      await expectInterrupted(() => runImport(first, ctx, names), failure);
      const { id, progress } = await row(ctx);
      expect(progress.part).toBe(when === "before" ? 2 : 3);
      expect(progress.next).toBeLessThan(55);
      const service = start({}, later, PARTS);
      expect((await service.listImports(ctx))[0]).toMatchObject({ id, status: "running" });
      const job = await settled(service, ctx, id);
      expect(job).toMatchObject({
        ...{ status: "completed_with_errors", undoable: true, refusedKept: true },
        counts: { created: 58, updated: 0, skipped: 0, errors: 2 },
        rows: [
          { row: 3, outcome: "error", code: "required_missing" },
          { row: 57, outcome: "error", code: "required_missing" },
        ],
      });
      expect(await stored(ctx)).toEqual(names.filter(Boolean));
      expect((await service.refusedRows(ctx, id)).rows.map((refused) => refused.row)).toEqual([
        3, 57,
      ]);
      expect(await row(ctx)).toMatchObject({ source: null, progress: null, previous: null });
      expect((await service.undoImport(ctx, id)).status).toBe("undone");
      expect(await stored(ctx)).toEqual([]);
    },
  );

  it("resumes a quote import with its workbook and does not double appended lines", async () => {
    const { ctx } = await createTestOrganization();
    const failure = new Error("Interrupted after the first part");
    const first = start(interruptPart(2, failure), undefined, PARTS);
    const records = createFixtureRecordService(ctx);
    const account = await records.create("Accounts", { Account_Name: "Example" });
    const item = await records.create("Products", { Product_Name: "Stock", Unit_Price: 5 });
    const existing = await records.create("Quotes", {
      Subject: "Imported 1",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: item.id }, Quantity: 1, List_Price: 5 },
      ],
    });
    const subjects = Array.from({ length: 40 }, (_, i) => `Imported ${i + 1}`);
    const main = await first.previewImport(ctx, "Quotes", {
      name: "quotes.csv",
      charset: "UTF-8",
      bytes: new TextEncoder().encode(
        ["Subject,Account Name", ...subjects.map((name) => `${name},${account.id}`)].join("\n"),
      ),
    });
    const sheet = await first.previewImport(ctx, "Quotes", {
      name: "lines.xlsx",
      charset: "UTF-8",
      dependentField: "Quoted_Items",
      bytes: serializeXlsx("Lines", [
        { cells: ["Parent ID", "Product Name", "Quantity", "List Price"] },
        ...subjects.flatMap((name) =>
          [2, 3].map((quantity) => ({ cells: [name, item.id, quantity, 5.5] })),
        ),
      ]),
    });
    onTestFinished(slowly());
    await expectInterrupted(
      () =>
        first.runImport(ctx, "Quotes", main.uploadId, {
          mode: "both",
          matchField: "Subject",
          ignoreEmptyOnUpdate: true,
          defaults: [],
          mapping: main.suggestedMapping,
          dependents: [
            {
              uploadId: sheet.uploadId,
              parentColumn: 0,
              mainColumn: 0,
              mapping: sheet.suggestedMapping,
            },
          ],
        }),
      failure,
    );
    const { id, progress, status } = await row(ctx);
    expect(status).toBe("running");
    expect(progress.part).toBe(1);
    expect(progress.next).toBeGreaterThan(0);
    expect(progress.next).toBeLessThan(subjects.length);
    const after = start({}, later, PARTS);
    const job = await settled(after, ctx, id);
    expect(job.counts).toEqual({ created: 39, updated: 1, errors: 0, skipped: 0 });
    const reopened = createFixtureRecordService(ctx);
    const { records: found } = await reopened.list("Quotes", {
      viewId: "all-quotes",
      page: 1,
      perPage: 100,
    });
    expect(found).toHaveLength(40);
    for (const quote of found) {
      const isExisting = quote.id === existing.id;
      const lines = subformRows(quote.fields.Quoted_Items);
      expect(lines.map(({ Quantity }) => Quantity)).toEqual(isExisting ? [1, 2, 3] : [2, 3]);
      expect(quote.fields.Grand_Total).toBe(isExisting ? 32.5 : 27.5);
    }
    expect((await after.undoImport(ctx, job.id)).status).toBe("undone");
    expect(await reopened.count("Quotes", { viewId: "all-quotes" })).toBe(1);
    expect(
      subformRows((await reopened.get("Quotes", existing.id)).fields.Quoted_Items),
    ).toHaveLength(3);
  });

  it("respects approval locks when appending lines to an existing quote", async () => {
    const { ctx: admin } = await createTestOrganization();
    const { ctx } = await addTestMember(admin, "member");
    const { ctx: approver } = await addTestMember(admin, "member");
    const approvals = new ApprovalService({
      systemRecords: (ctx) => createFixtureRecordService(ctx, { system: true }),
    });
    const process = await approvals.processes.create(admin, "approval", {
      name: "Quote approval",
      module: "Quotes",
      trigger: "create",
      steps: [
        { name: "Review", rule: "any", approvers: { kind: "users", refs: [approver.userId] } },
      ],
    });
    await approvals.processes.update(admin, "approval", process.id, { active: true });
    const account = await createFixtureRecordService(admin).create("Accounts", {
      Account_Name: "Example",
    });
    const product = await createFixtureRecordService(admin).create("Products", {
      Product_Name: "Stock",
      Unit_Price: 10,
    });
    const observer = approvals.writeObserver(ctx);
    const records = createFixtureRecordService(ctx, { writeObserver: observer });
    const quote = await records.create("Quotes", {
      Subject: "Pending",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 10 },
      ],
    });
    const [pending] = (await approvals.listQueue(approver, { type: "approval" })).items;
    expect(pending).toBeDefined();
    const transfers = start({}, undefined, { observer });
    const update = async () => {
      const main = await transfers.previewImport(ctx, "Quotes", {
        name: "quotes.csv",
        charset: "UTF-8",
        bytes: new TextEncoder().encode(`Record ID\n${quote.id}\n`),
      });
      const lines = await transfers.previewImport(ctx, "Quotes", {
        name: "lines.csv",
        charset: "UTF-8",
        dependentField: "Quoted_Items",
        bytes: new TextEncoder().encode(`Parent ID,Product Name\n${quote.id},${product.id}\n`),
      });
      return transfers.runImport(ctx, "Quotes", main.uploadId, {
        mode: "update",
        matchField: "id",
        ignoreEmptyOnUpdate: true,
        defaults: [],
        mapping: main.suggestedMapping,
        dependents: [
          {
            uploadId: lines.uploadId,
            parentColumn: 0,
            mainColumn: 0,
            mapping: lines.suggestedMapping,
          },
        ],
      });
    };
    expect((await update()).rows).toMatchObject([
      { code: "record_locked_for_approval", outcome: "error" },
    ]);
    await approvals.decide(approver, pending?.id ?? "", "approve");
    expect((await update()).counts).toMatchObject({ updated: 1, errors: 0 });
    const saved = await createFixtureRecordService(ctx).get("Quotes", quote.id);
    expect(subformRows(saved.fields.Quoted_Items)).toHaveLength(2);
    expect(saved.fields.Grand_Total).toBe(20);
  });

  it("lets a process that was taken for dead store nothing more", async () => {
    const { ctx } = await createTestOrganization();
    const restore = slowly();
    const store = createPostgresTransferStore();
    let go = () => {};
    const held = new Promise<void>((resolve) => {
      go = resolve;
    });
    let reached = () => {};
    const waits = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let refusal: unknown;
    let asked = 0;
    const slow = start(
      {
        async storePart(...args) {
          await store.storePart(...args).catch((error) => {
            refusal = error;
            throw error;
          });
        },
      },
      undefined,
      {
        ...PARTS,
        // Asked at the beginning of each part.
        async erasedAddresses() {
          if (++asked === 3) {
            reached();
            await held;
          }
          return new Set();
        },
      },
    );
    const names = people(40);
    const first = runImport(slow, ctx, names);
    const refused = expect(first).rejects.toMatchObject({ code: "import_unconfirmed" });
    await waits;
    // The third part is under way when somebody else goes on after the second.
    const service = start({}, later, PARTS);
    const [{ id } = { id: "" }] = await service.listImports(ctx);
    await vi.waitFor(async () => expect((await row(ctx)).attempt).toBe(1));
    go();
    await refused;
    expect(refusal).toBeInstanceOf(ImportTakenOverError);
    const job = await settled(service, ctx, id);
    restore();
    expect(job.counts).toEqual({ created: 40, updated: 0, skipped: 0, errors: 0 });
    expect(await stored(ctx)).toEqual(names);
  });

  it("goes back to the part before when an observer refuses the last one", async () => {
    const { ctx } = await createTestOrganization();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const restore = slowly();
    let refusals = 0;
    const observer: RecordWriteObserver = {
      assertEditable: async () => {},
      async submit(events) {
        if (!events.some(({ record }) => record.fields.Last_Name === "Person 20")) return;
        if (refusals++ === 0) throw new WriteObserverFailure("no request");
      },
      afterWrite: async () => {},
    };
    const service = start({}, undefined, { ...PARTS, observer });
    const names = people(40);
    await expect(runImport(service, ctx, names)).rejects.toMatchObject({
      code: "import_unconfirmed",
    });
    const job = await settled(service, ctx, (await row(ctx)).id);
    restore();
    log.mockRestore();
    expect(refusals).toBe(2);
    expect(job.counts.created).toBe(40);
    expect(await stored(ctx)).toEqual(names);
  });

  it("ends with what it has when it cannot go on, and can be undone", async () => {
    const { ctx } = await createTestOrganization();
    onTestFinished(slowly());
    const failure = new Error("Interrupted after the third part");
    const first = start(interruptPart(4, failure), undefined, PARTS);
    await expectInterrupted(() => runImport(first, ctx, people(40)), failure);
    // Somebody is erased: the file is not kept any longer.
    await withOrg(ctx, (tx) => forgetInTransfers(tx, ctx.orgId, [], []));
    const { id, source, progress } = await row(ctx);
    expect(source).toBeNull();
    const service = start({}, later, PARTS);
    const job = await settled(service, ctx, id);
    expect(job).toMatchObject({
      ...{ status: "failed", code: "incomplete", undoable: true },
      counts: { created: progress.next, errors: 0 },
    });
    expect(await stored(ctx)).toEqual(people(progress.next));
    await service.undoImport(ctx, id);
    expect(await stored(ctx)).toEqual([]);
  });

  it("gives other writes their turn soon, and stores theirs and its own once", async () => {
    const { ctx } = await createTestOrganization();
    const limits = { partMs: 60_000, sharedPartMs: 5 };
    const service = start({}, undefined, { limits });
    const names = people(1_500);
    let done = false;
    const running = runImport(service, ctx, names).finally(() => {
      done = true;
    });
    await vi.waitFor(async () => expect((await row(ctx))?.status).toBe("running"));
    const other = createFixtureRecordService({ ...ctx });
    const { id } = await other.create("Accounts", { Account_Name: "Neighbour" });
    let saves = 0;
    while (!done) {
      await other.update("Accounts", id, { Employees: ++saves });
      // Its turn came before the import was over.
      if (saves === 1) expect(done).toBe(false);
    }
    const job = await running;
    expect(saves).toBeGreaterThan(3);
    expect(job.counts).toEqual({ created: 1_500, updated: 0, skipped: 0, errors: 0 });
    expect(await stored(ctx)).toEqual(names);
    forgetRecordStoresForTests();
    expect(await stored(ctx)).toEqual(names);
    expect((await other.get("Accounts", id)).fields.Employees).toBe(saves);
    expect((await service.undoImport(ctx, job.id)).status).toBe("undone");
    expect(await stored(ctx)).toEqual([]);
  });
});

describe("what is stored", () => {
  it("goes with the organization", async () => {
    const { ctx } = await createTestOrganization();
    const service = start();
    await runImport(service, ctx, ["Ada"]);
    await service.runExport(ctx, { module: "Leads", fields: "all" });
    await admin.query("delete from organizations where id = $1", [ctx.orgId]);
    for (const table of ["transfer_imports", "transfer_exports"]) {
      const { rows } = await admin.query(
        `select count(*)::int as n from ${table} where organization_id = $1`,
        [ctx.orgId],
      );
      expect(rows).toEqual([{ n: 0 }]);
    }
  });

  it("loses the refused rows of every import when a person is erased", async () => {
    const { ctx } = await createTestOrganization();
    const service = start();
    // The second row has no last name.
    const job = await runImport(service, ctx, ["Ada", ""]);
    expect(job).toMatchObject({ refusedKept: true, counts: { created: 1, errors: 1 } });
    expect((await service.refusedRows(ctx, job.id)).rows).toEqual([{ row: 3, cells: ["", "C"] }]);
    await withOrg(ctx, (tx) => forgetInTransfers(tx, ctx.orgId, [], []));
    await expect(service.refusedRows(ctx, job.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await service.getImport(ctx, job.id)).refusedKept).toBeUndefined();
  });

  it("keeps the lines of exports without what names an erased person", async () => {
    const { ctx } = await createTestOrganization();
    const store = createPostgresTransferStore();
    const now = new Date();
    const add = async (fileName: string, viewName: string | null) => {
      const id = randomUUID();
      const scope = viewName
        ? { id: "v1", name: viewName, systemDefined: false, plural: "Leads" }
        : null;
      await store.addExport(
        ctx,
        {
          id,
          module: "Leads",
          scope: scope ? { kind: "view", ...scope } : { kind: "selected", count: 2 },
          request: { ...(scope ? { viewId: "v1" } : { ids: ["1", "2"] }), fields: "all" },
          createdBy: { id: ctx.userId, name: "" },
          createdAt: now.toISOString(),
          status: "running",
          rowCount: 0,
          fileName,
          file: "none",
        },
        [],
        now,
      );
      await store.completeExport(ctx, id, { rowCount: 2, bytes: 10 }, 1000);
      return id;
    };
    const [view, file, other] = [
      await add("Leads.csv", "Calls with ada lovelace"),
      await add("ada@example.com.csv", null),
      await add("Leads.csv", "Open leads"),
    ];
    // As people write file names, and as a Mac stores them.
    const written = [
      await add("sukru_isik-2026.csv", null),
      await add("ŞÜKRÜ IŞIK.csv", null),
      await add("Şükrü Işık.csv".normalize("NFD"), "Şükrü  IŞIK"),
    ];
    await withOrg(ctx, (tx) =>
      forgetInTransfers(
        tx,
        ctx.orgId,
        [{ id: "1" }],
        ["ada@example.com", "Ada Lovelace", "Şükrü Işık"],
      ),
    );
    const { rows } = await admin.query(
      `select id, file_name, scope->>'name' as view, scope->>'kind' as kind, request, row_count, file
       from transfer_exports where organization_id = $1`,
      [ctx.orgId],
    );
    const line = (id: string) => rows.find((row) => row.id === id);
    const kept = { row_count: 2, file: "erased" };
    expect(line(view)).toMatchObject({ ...kept, file_name: "Leads.csv", view: "—", kind: "view" });
    expect(line(file)).toMatchObject({ ...kept, file_name: "—", view: null, kind: "selected" });
    expect(line(file)?.request).toEqual({ ids: ["2"], fields: "all" });
    expect(line(other)).toMatchObject({ ...kept, file_name: "Leads.csv", view: "Open leads" });
    for (const id of written) expect(line(id)?.file_name).toBe("—");
    expect(line(written[2] ?? "")?.view).toBe("—");
  });

  it("is closed to a session of another organization, by row level security", async () => {
    const { ctx } = await createTestOrganization();
    const store = createPostgresTransferStore();
    await store.addExport(
      ctx,
      {
        id: randomUUID(),
        module: "Leads",
        scope: { kind: "selected", count: 1 },
        request: { ids: ["1"], fields: "all" },
        createdBy: { id: ctx.userId, name: "" },
        createdAt: new Date().toISOString(),
        status: "running",
        rowCount: 0,
        fileName: "Leads.csv",
        file: "none",
      },
      [],
      new Date(),
    );
    const { rows } = await db.$client.query("select count(*)::int as n from transfer_exports");
    expect(rows).toEqual([{ n: 0 }]);
  });
});
