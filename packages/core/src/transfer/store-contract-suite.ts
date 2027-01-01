import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { TransferStore } from "./store";
import type { ExportJob, ImportJob } from "./types";

const START = Date.parse("2026-12-01T08:00:00Z");
const at = (seconds: number) => new Date(START + seconds * 1000);
const query = (seconds: number, userId?: string) => ({
  now: at(seconds),
  since: at(-1000),
  ...(userId ? { userId } : {}),
});

/** What every place that keeps the history of transfers has to do. */
export function describeTransferStoreContract(
  name: string,
  open: () => Promise<{ store: TransferStore; org: { orgId: string }; userId: string }>,
) {
  const importJob = (userId: string, more: Partial<ImportJob> = {}): ImportJob => ({
    id: randomUUID(),
    module: "Leads",
    fileName: "Adaylar.csv",
    createdBy: { id: userId, name: "" },
    createdAt: at(0).toISOString(),
    status: "running",
    counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
    undoable: false,
    rows: [],
    ...more,
  });
  const exportJob = (userId: string, more: Partial<ExportJob> = {}): ExportJob => ({
    id: randomUUID(),
    module: "Leads",
    scope: { kind: "selected", count: 2 },
    request: { ids: ["1", "2"], fields: { include: ["Email"] } },
    createdBy: { id: userId, name: "" },
    createdAt: at(0).toISOString(),
    status: "running",
    rowCount: 0,
    fileName: "Leads.csv",
    file: "none",
    ...more,
  });

  describe(`transfer store: ${name}`, () => {
    it("keeps the rows an import refused until its module loses records for good", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      const refused = { headers: ["Ad"], rows: [{ row: 3, cells: ["Ayşe \u0000"] }] };
      await store.addImport(org, job, at(60));
      const done: ImportJob = { ...job, status: "completed_with_errors" };
      await store.prepareImport(org, done, [], refused);
      expect(await store.refusedRows(org, job.id, query(1))).toBeUndefined();
      await store.completeImport(org, job.id);
      expect((await store.import(org, job.id, query(1)))?.job.refusedKept).toBe(true);
      expect(await store.refusedRows(org, job.id, query(1))).toEqual(refused);
      expect(await store.refusedRows(org, job.id, query(1, randomUUID()))).toBeUndefined();
      expect(await store.refusedRows(org, randomUUID(), query(1))).toBeUndefined();

      await store.loseRefusedRows(org, ["Contacts"]);
      expect(await store.refusedRows(org, job.id, query(1))).toEqual(refused);
      await store.loseRefusedRows(org, ["Leads"]);
      expect(await store.refusedRows(org, job.id, query(1))).toBeUndefined();
      expect((await store.import(org, job.id, query(1)))?.job).toEqual(done);
    });

    it("gives an import its result only once its records are stored", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      await store.addImport(org, job, at(60));
      const result: ImportJob = {
        ...job,
        status: "completed_with_errors",
        counts: { created: 2, updated: 1, skipped: 0, errors: 1, warnings: 1 },
        undoable: true,
        rows: [{ row: 3, outcome: "error", code: "invalid_value", field: "Email" }],
      };
      await store.prepareImport(org, result, ["a", "b"]);
      expect(await store.import(org, job.id, query(1))).toEqual({ job, silent: false });
      expect(await store.claimUndo(org, job.id, at(1), at(61))).toBeNull();
      await store.completeImport(org, job.id);
      expect(await store.import(org, job.id, query(1))).toEqual({ job: result, silent: false });
      expect(await store.imports(org, query(1))).toEqual([{ job: result, silent: false }]);
    });

    it("lets one caller at a time go on with an import that stored parts", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      const part = (number: number) => ({
        ...{ part: number, next: number * 10, createdIds: [`id ${number}`] },
        counts: { created: number, updated: 0, skipped: 0, errors: 0 },
        rows: [],
      });
      const source = JSON.stringify({ cells: ["Ayşe \u0000"] });
      await store.addImport(org, job, at(60));
      // Without a part there is nothing to go on with.
      expect(await store.claimImport(org, job.id, at(60), at(120))).toBeNull();
      await store.storePart(org, job.id, part(1), { attempt: 0 }, source);
      // The same part again, because another process wrote first.
      await store.storePart(org, job.id, part(1), { attempt: 0 });
      expect(await store.import(org, job.id, query(60))).toEqual({
        ...{ job, silent: true, partial: true },
      });
      expect(await store.claimImport(org, job.id, at(59), at(120))).toBeNull();
      expect(await store.claimImport(org, job.id, at(60), at(120))).toEqual({
        ...{ attempt: 1, source, progress: part(1) },
      });
      expect(await store.claimImport(org, job.id, at(61), at(121))).toBeNull();
      // The first one lives, but may not store anything more.
      const late = { attempt: 0 };
      const over = { name: "ImportTakenOverError" };
      await expect(store.storePart(org, job.id, part(2), late)).rejects.toMatchObject(over);
      const result: ImportJob = { ...job, status: "completed", undoable: true };
      const prepared = store.prepareImport(org, result, ["a"], undefined, late);
      await expect(prepared).rejects.toMatchObject(over);
      await store.releaseImport(org, job.id, 0, at(62));
      expect(await store.claimImport(org, job.id, at(63), at(123))).toBeNull();

      await store.storePart(org, job.id, part(2), { attempt: 1 });
      await store.releaseImport(org, job.id, 1, at(64));
      expect(await store.claimImport(org, job.id, at(64), at(124))).toEqual({
        ...{ attempt: 2, source, progress: part(2), previous: part(1) },
      });
      await store.loseRefusedRows(org, ["Leads"]);
      expect((await store.claimImport(org, job.id, at(124), at(180)))?.source).toBeUndefined();
      // Nor are the rows kept that it did not take: whoever was erased may be in them.
      const refused = { headers: ["Name"], rows: [{ row: 2, cells: ["Ayşe"] }] };
      await store.prepareImport(org, { ...result, status: "failed" }, ["a"], refused, {
        attempt: 3,
      });
      await store.completeImport(org, job.id, "incomplete");
      expect(await store.refusedRows(org, job.id, query(300))).toBeUndefined();
      expect(await store.import(org, job.id, query(300))).toEqual({
        job: { ...result, status: "failed", code: "incomplete" },
        silent: false,
      });
      expect(await store.claimImport(org, job.id, at(300), at(360))).toBeNull();
    });

    it("tells a job whose process went silent from one that is running", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      const other = exportJob(userId);
      await store.addImport(org, job, at(60));
      await store.addExport(org, other, ["Email"], at(60));
      const silent = async (seconds: number) => [
        (await store.import(org, job.id, query(seconds)))?.silent,
        (await store.export(org, other.id, query(seconds)))?.silent,
      ];
      expect(await silent(59)).toEqual([false, false]);
      expect(await silent(60)).toEqual([true, true]);
      await store.renew(org, "import", job.id, at(120));
      await store.renew(org, "export", other.id, at(120));
      expect(await silent(60)).toEqual([false, false]);
      await store.failImport(org, job.id, "interrupted");
      await store.failExport(org, other.id, "interrupted");
      await store.renew(org, "import", job.id, at(300));
      expect(await store.import(org, job.id, query(200))).toEqual({
        job: { ...job, status: "failed", code: "interrupted" },
        silent: false,
      });
      expect(await store.export(org, other.id, query(200))).toEqual({
        job: { ...other, status: "failed", code: "interrupted" },
        silent: false,
        columns: ["Email"],
      });
    });

    it("believes a slow import that was taken for a dead one", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      await store.addImport(org, job, at(60));
      await store.failImport(org, job.id, "interrupted");
      const result: ImportJob = { ...job, status: "completed", undoable: true };
      await store.prepareImport(org, result, ["a"]);
      // Its records may still be stored, so the next look has to ask for them again.
      expect(await store.import(org, job.id, query(1))).toEqual({
        job: { ...job, status: "failed", code: "interrupted" },
        silent: true,
      });
      await store.completeImport(org, job.id);
      expect(await store.import(org, job.id, query(1))).toEqual({ job: result, silent: false });
    });

    it("lets one caller undo at a time, and once", async () => {
      const { store, org, userId } = await open();
      const job = importJob(userId);
      await store.addImport(org, job, at(60));
      await store.prepareImport(org, { ...job, status: "completed", undoable: true }, ["a", "b"]);
      await store.completeImport(org, job.id);
      expect(await store.createdIds(org, job.id)).toEqual(["a", "b"]);
      expect(await store.claimUndo(org, job.id, at(1), at(61))).toEqual(["a", "b"]);
      expect(await store.claimUndo(org, job.id, at(2), at(62))).toBeNull();
      expect((await store.import(org, job.id, query(2)))?.job.undoable).toBe(false);
      // The process of the first one died.
      expect((await store.import(org, job.id, query(61)))?.job.undoable).toBe(true);
      expect(await store.claimUndo(org, job.id, at(61), at(121))).toEqual(["a", "b"]);
      await store.endUndo(org, job.id, false);
      expect(await store.claimUndo(org, job.id, at(62), at(122))).toEqual(["a", "b"]);
      await store.endUndo(org, job.id, true);
      expect((await store.import(org, job.id, query(200)))?.job).toMatchObject({
        status: "undone",
        undoable: false,
      });
      await store.completeImport(org, job.id);
      expect(await store.claimUndo(org, job.id, at(200), at(260))).toBeNull();
      expect(await store.createdIds(org, job.id)).toBeNull();
    });

    it("lists the newest first, for one person or for all, and drops what is over", async () => {
      const { store, org, userId } = await open();
      const stranger = randomUUID();
      const early = importJob(userId, { createdAt: at(1).toISOString() });
      const first = importJob(userId, { createdAt: at(5).toISOString() });
      const second = importJob(stranger, { createdAt: at(5).toISOString() });
      for (const job of [first, early, second]) await store.addImport(org, job, at(60));
      const ids = async (user?: string) =>
        (await store.imports(org, query(9, user))).map(({ job }) => job.id);
      expect(await ids()).toEqual([second.id, first.id, early.id]);
      expect(await ids(userId)).toEqual([first.id, early.id]);
      expect(await store.import(org, second.id, query(9, userId))).toBeUndefined();
      expect(await store.import(org, "not-an-id", query(9))).toBeUndefined();
      expect(await store.imports(org, { now: at(9), since: at(5) })).toEqual([]);
      await store.expire(org, at(1), at(1));
      expect(await ids()).toEqual([second.id, first.id]);
    });

    it("keeps the line of an export longer than its file", async () => {
      const { store, org, userId } = await open();
      const jobs = [1, 3].map((second) =>
        exportJob(userId, { createdAt: at(second).toISOString() }),
      );
      for (const job of jobs) {
        await store.addExport(org, job, [], at(60));
        await store.completeExport(org, job.id, { rowCount: 1, bytes: 1 }, 100);
      }
      const files = async () => (await store.exports(org, query(9))).map(({ job }) => job.file);
      await store.expire(org, at(2), at(0));
      expect(await files()).toEqual(["stored", "expired"]);
      await store.expire(org, at(2), at(1));
      expect(await files()).toEqual(["stored"]);
    });

    it("drops the oldest files first and keeps every line and the newest file", async () => {
      const { store, org, userId } = await open();
      const jobs = [1, 2, 3, 4].map((second) =>
        exportJob(userId, { createdAt: at(second).toISOString() }),
      );
      const [a, b, c, d] = jobs as [ExportJob, ExportJob, ExportJob, ExportJob];
      for (const job of jobs) await store.addExport(org, job, ["Email"], at(60));
      const finish = (job: ExportJob, bytes: number) =>
        store.completeExport(org, job.id, { rowCount: 7, bytes }, 9);
      expect(await finish(a, 5)).toEqual([]);
      expect(await finish(b, 5)).toEqual([a.id]);
      await store.failExport(org, c.id, "export_too_large");
      expect(await finish(d, 20)).toEqual([b.id]);
      const list = (await store.exports(org, query(9))).map(({ job }) => [job.id, job.file]);
      expect(list).toEqual([
        [d.id, "stored"],
        [c.id, "none"],
        [b.id, "dropped"],
        [a.id, "dropped"],
      ]);
      expect((await store.export(org, d.id, query(9)))?.job).toEqual({
        ...d,
        status: "completed",
        rowCount: 7,
        file: "stored",
      });
    });

    it("notes why a file is gone, by export and by module", async () => {
      const { store, org, userId } = await open();
      const leads = exportJob(userId);
      const deals = exportJob(userId, { module: "Deals" });
      const calls = exportJob(userId, { module: "Calls" });
      for (const job of [leads, deals, calls]) {
        await store.addExport(org, job, [], at(60));
        await store.completeExport(org, job.id, { rowCount: 1, bytes: 1 }, 100);
      }
      expect(await store.loseFiles(org, { modules: ["Leads", "Tasks"] }, "erased")).toEqual([
        leads.id,
      ]);
      expect(await store.loseFiles(org, { ids: [leads.id, deals.id] }, "missing")).toEqual([
        deals.id,
      ]);
      const file = async ({ id }: ExportJob) => (await store.export(org, id, query(1)))?.job.file;
      expect([await file(leads), await file(deals), await file(calls)]).toEqual([
        "erased",
        "missing",
        "stored",
      ]);
      await store.removeExport(org, calls.id);
      expect(await file(calls)).toBeUndefined();
    });

    it("ends a running export of a module whose records were deleted for good", async () => {
      const { store, org, userId } = await open();
      const job = exportJob(userId);
      const other = exportJob(userId, { module: "Deals" });
      for (const item of [job, other]) await store.addExport(org, item, [], at(60));
      expect(await store.loseFiles(org, { modules: ["Leads"] }, "erased")).toEqual([]);
      expect(await store.completeExport(org, job.id, { rowCount: 1, bytes: 1 }, 9)).toBeNull();
      expect((await store.export(org, job.id, query(1)))?.job).toEqual({
        ...job,
        status: "failed",
        code: "erased",
      });
      expect(await store.completeExport(org, other.id, { rowCount: 1, bytes: 1 }, 9)).toEqual([]);
    });

    it("keeps organizations apart", async () => {
      const { store, org, userId } = await open();
      const foreign = (await open()).org;
      const job = importJob(userId);
      const file = exportJob(userId);
      await store.addImport(org, job, at(60));
      await store.addExport(org, file, [], at(60));
      await store.completeExport(org, file.id, { rowCount: 1, bytes: 1 }, 100);
      expect(await store.imports(foreign, query(1))).toEqual([]);
      expect(await store.import(foreign, job.id, query(1))).toBeUndefined();
      expect(await store.export(foreign, file.id, query(1))).toBeUndefined();
      expect(await store.loseFiles(foreign, { ids: [file.id] }, "missing")).toEqual([]);
      await store.failImport(foreign, job.id, "stopped");
      await store.expire(foreign, at(9999), at(9999));
      expect((await store.import(org, job.id, query(1)))?.job.status).toBe("running");
      expect((await store.export(org, file.id, query(1)))?.job.file).toBe("stored");
    });
  });
}
