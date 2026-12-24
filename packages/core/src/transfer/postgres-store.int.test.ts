import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService, openRecordStore } from "../records/fixture";
import { forgetRecordStoresForTests, loadedStore } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { type RecordWriteObserver, WriteObserverFailure } from "../records/write-observer";
import { type OrgContext, withOrg } from "../tenancy";
import { createTestOrganization } from "../testing";
import { createDiskExportFiles } from "./disk-export-files";
import { createPostgresTransferStore, forgetInTransfers } from "./postgres-store";
import { createTransferService, TRANSFER_LEASE_MS } from "./service";
import { ImportTakenOverError, type TransferStore } from "./store";
import { describeTransferStoreContract } from "./store-contract-suite";
import type { TransferDependencies } from "./types";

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
  /** A server that dies while it stores the given part, before or after its commit. */
  async function dies(ctx: OrgContext, at: number, when: "before" | "after", names: string[]) {
    const store = createPostgresTransferStore();
    let reached = () => {};
    const died = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const never = new Promise<void>(() => {});
    const service = start(
      {
        async storePart(...args) {
          const { part } = args[2];
          if (when === "before" && part === at) {
            // The connection goes with the process, and with it what was not committed.
            reached();
            throw new Error("the server died");
          }
          if (when === "after" && part === at + 1) {
            reached();
            throw new Error("the server died");
          }
          await store.storePart(...args);
        },
        releaseImport: () => never,
      },
      undefined,
      PARTS,
    );
    void runImport(service, ctx, names);
    await died;
    await new Promise((resolve) => setTimeout(resolve, 50));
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
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const restore = slowly();
      const names = people(60);
      // One row that cannot be taken in the first part, and one near the end.
      names[1] = "";
      names[55] = "";
      await dies(ctx, 3, when, names);
      const { id, progress } = await row(ctx);
      expect(progress.part).toBe(when === "before" ? 2 : 3);
      expect(progress.next).toBeLessThan(55);
      const service = start({}, later, PARTS);
      expect((await service.listImports(ctx))[0]).toMatchObject({ id, status: "running" });
      const job = await settled(service, ctx, id);
      restore();
      log.mockRestore();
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
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const restore = slowly();
    await dies(ctx, 3, "after", people(40));
    // Somebody is erased: the file is not kept any longer.
    await withOrg(ctx, (tx) => forgetInTransfers(tx, ctx.orgId, [], []));
    const { id, source, progress } = await row(ctx);
    expect(source).toBeNull();
    const service = start({}, later, PARTS);
    const job = await settled(service, ctx, id);
    restore();
    log.mockRestore();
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
