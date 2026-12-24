import type { OrgContext } from "../tenancy/types";
import type { ExportFileState, ExportJob, ImportJob, RefusedRows, TransferFailure } from "./types";

type Org = Pick<OrgContext, "orgId">;
/** Entries created before `since` are over; `userId` limits the list to one person's jobs. */
export interface TransferQuery {
  now: Date;
  since: Date;
  userId?: string;
}
export interface TransferEntry<Job> {
  job: Job;
  /**
   * It is stored as running, but its process has not been heard of for too long. An import that
   * was ended for that reason stays silent if it has a result: its records may come after all.
   */
  silent: boolean;
}

/**
 * The history of imports and exports. A job is stored before it starts; its process renews
 * `until` while it works, so a job whose process died can be told from one that is running.
 */
export interface TransferStore {
  addImport(org: Org, job: ImportJob, until: Date): Promise<void>;
  /**
   * Stores the result before the records are stored. It counts only after `completeImport`, so a
   * crash in between leaves both the result and the question whether the records are there.
   * `refused` is kept with it until somebody is erased or records are deleted for good.
   */
  prepareImport(
    org: Org,
    job: ImportJob,
    createdIds: readonly string[],
    refused?: RefusedRows,
  ): Promise<void>;
  /** Undefined when the import is not there or its refused rows are not kept. */
  refusedRows(org: Org, id: string, query: TransferQuery): Promise<RefusedRows | undefined>;
  /** Forgets the refused rows of imports into these modules. */
  loseRefusedRows(org: Org, modules: readonly string[]): Promise<void>;
  completeImport(org: Org, id: string): Promise<void>;
  failImport(org: Org, id: string, code: TransferFailure): Promise<void>;
  /** Newest first. */
  imports(org: Org, query: TransferQuery): Promise<TransferEntry<ImportJob>[]>;
  import(org: Org, id: string, query: TransferQuery): Promise<TransferEntry<ImportJob> | undefined>;
  /** The records the import added, for the one caller who may undo it now; null for others. */
  claimUndo(org: Org, id: string, now: Date, until: Date): Promise<string[] | null>;
  endUndo(org: Org, id: string, undone: boolean): Promise<void>;

  /** `columns`: the fields in the file; a download needs the right to see each of them. */
  addExport(org: Org, job: ExportJob, columns: readonly string[], until: Date): Promise<void>;
  /**
   * Stores the result and answers the exports whose files have to make room for it, or null when
   * the export was ended meanwhile and its file must not be kept.
   */
  completeExport(
    org: Org,
    id: string,
    result: { rowCount: number; bytes: number },
    budget: number,
  ): Promise<string[] | null>;
  failExport(org: Org, id: string, code: NonNullable<ExportJob["code"]>): Promise<void>;
  /** Forgets an export that was refused. */
  removeExport(org: Org, id: string): Promise<void>;
  exports(org: Org, query: TransferQuery): Promise<TransferEntry<ExportJob>[]>;
  export(
    org: Org,
    id: string,
    query: TransferQuery,
  ): Promise<(TransferEntry<ExportJob> & { columns: string[] }) | undefined>;
  /**
   * Notes why the files are gone and answers whose files these were. Exports of the modules that
   * are still running end as well.
   */
  loseFiles(
    org: Org,
    which: { ids: readonly string[] } | { modules: readonly string[] },
    state: Exclude<ExportFileState, "none" | "stored">,
  ): Promise<string[]>;

  renew(org: Org, kind: "import" | "export", id: string, until: Date): Promise<void>;
  /**
   * Deletes the imports that were created before `since` and the exports before `exportsSince`.
   * The files of exports before `since` are no longer kept.
   */
  expire(org: Org, since: Date, exportsSince: Date): Promise<void>;
}

const copy = <T>(value: T): T => structuredClone(value);

/** The files that no longer fit when the newest is always kept, whatever its size. */
export function filesOverBudget(
  newestFirst: readonly { id: string; bytes: number }[],
  budget: number,
): string[] {
  let total = 0;
  return newestFirst
    .filter(({ bytes }, index) => {
      total += bytes;
      return index > 0 && total > budget;
    })
    .map(({ id }) => id);
}

interface MemoryImport {
  job: ImportJob;
  result?: { job: ImportJob; createdIds: string[] };
  refused?: RefusedRows;
  createdIds: string[];
  until: number;
}
interface MemoryExport {
  job: ExportJob;
  columns: string[];
  bytes: number;
  until: number;
}
/** The history in the memory of the process: tests, and services without a database. */
export function createMemoryTransferStore(): TransferStore {
  const orgs = new Map<
    string,
    { imports: Map<string, MemoryImport>; exports: Map<string, MemoryExport> }
  >();
  const of = ({ orgId }: Org) => {
    let org = orgs.get(orgId);
    if (!org) {
      org = { imports: new Map(), exports: new Map() };
      orgs.set(orgId, org);
    }
    return org;
  };
  const known = (
    { job }: { job: { createdAt: string; createdBy: { id: string } } },
    { since, userId }: TransferQuery,
  ) =>
    Date.parse(job.createdAt) > since.getTime() &&
    (userId === undefined || job.createdBy.id === userId);
  const shown = <Job extends ImportJob | ExportJob>(
    entry: { job: Job; until: number; result?: unknown },
    { now }: TransferQuery,
  ): TransferEntry<Job> => {
    const busy = entry.until > now.getTime();
    return {
      job: {
        ...copy(entry.job),
        ...("undoable" in entry.job ? { undoable: entry.job.undoable && !busy } : {}),
      },
      silent:
        (entry.job.status === "running" && !busy) ||
        (entry.job.code === "interrupted" && entry.result !== undefined),
    };
  };
  const newest = <Entry extends { job: { createdAt: string } }>(entries: Map<string, Entry>) =>
    [...entries.values()].reverse().sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt));
  const change = <Entry>(entries: Map<string, Entry>, id: string, edit: (entry: Entry) => void) => {
    const entry = entries.get(id);
    if (entry) edit(entry);
  };
  return {
    async addImport(org, job, until) {
      of(org).imports.set(job.id, { job: copy(job), createdIds: [], until: until.getTime() });
    },
    async prepareImport(org, job, createdIds, refused) {
      change(of(org).imports, job.id, (entry) => {
        entry.result = {
          job: { ...copy(job), ...(refused ? { refusedKept: true } : {}) },
          createdIds: [...createdIds],
        };
        if (refused) entry.refused = copy(refused);
        else delete entry.refused;
      });
    },
    async refusedRows(org, id, query) {
      const entry = of(org).imports.get(id);
      return entry?.job.refusedKept && known(entry, query) ? copy(entry.refused) : undefined;
    },
    async loseRefusedRows(org, modules) {
      for (const entry of of(org).imports.values())
        if (modules.includes(entry.job.module)) {
          delete entry.refused;
          delete entry.job.refusedKept;
          delete entry.result?.job.refusedKept;
        }
    },
    async completeImport(org, id) {
      change(of(org).imports, id, (entry) => {
        if (entry.result) Object.assign(entry, entry.result);
        delete entry.result;
        entry.until = 0;
      });
    },
    async failImport(org, id, code) {
      change(of(org).imports, id, (entry) => {
        entry.job = { ...entry.job, status: "failed", code };
        entry.until = 0;
      });
    },
    async imports(org, query) {
      return newest(of(org).imports)
        .filter((entry) => known(entry, query))
        .map((entry) => shown(entry, query));
    },
    async import(org, id, query) {
      const entry = of(org).imports.get(id);
      return entry && known(entry, query) ? shown(entry, query) : undefined;
    },
    async claimUndo(org, id, now, until) {
      const entry = of(org).imports.get(id);
      if (!entry?.job.undoable || entry.until > now.getTime()) return null;
      entry.until = until.getTime();
      return [...entry.createdIds];
    },
    async endUndo(org, id, undone) {
      change(of(org).imports, id, (entry) => {
        entry.until = 0;
        if (!undone) return;
        entry.job = { ...entry.job, status: "undone", undoable: false };
        entry.createdIds = [];
      });
    },
    async addExport(org, job, columns, until) {
      of(org).exports.set(job.id, {
        job: copy(job),
        columns: [...columns],
        bytes: 0,
        until: until.getTime(),
      });
    },
    async completeExport(org, id, { rowCount, bytes }, budget) {
      const { exports } = of(org);
      const entry = exports.get(id);
      if (entry?.job.status !== "running") return null;
      // The one that finished last counts as the newest.
      exports.delete(id);
      const { code: _code, ...job } = entry.job;
      exports.set(id, {
        ...entry,
        job: { ...job, status: "completed", rowCount, file: "stored" },
        bytes,
        until: 0,
      });
      const kept = [...exports.values()].reverse().filter(({ job }) => job.file === "stored");
      const over = filesOverBudget(
        kept.map((item) => ({ id: item.job.id, bytes: item.bytes })),
        budget,
      );
      return this.loseFiles(org, { ids: over }, "dropped");
    },
    async failExport(org, id, code) {
      change(of(org).exports, id, (entry) => {
        if (entry.job.status !== "running") return;
        entry.job = { ...entry.job, status: "failed", code };
        entry.until = 0;
      });
    },
    async removeExport(org, id) {
      of(org).exports.delete(id);
    },
    async exports(org, query) {
      return newest(of(org).exports)
        .filter((entry) => known(entry, query))
        .map((entry) => shown(entry, query));
    },
    async export(org, id, query) {
      const entry = of(org).exports.get(id);
      return entry && known(entry, query)
        ? { ...shown(entry, query), columns: [...entry.columns] }
        : undefined;
    },
    async loseFiles(org, which, state) {
      const lost: string[] = [];
      for (const entry of of(org).exports.values()) {
        const { job } = entry;
        const meant =
          "ids" in which ? which.ids.includes(job.id) : which.modules.includes(job.module);
        if (meant && "modules" in which && job.status === "running") {
          entry.job = { ...job, status: "failed", code: "erased" };
          entry.until = 0;
        }
        if (!meant || job.file !== "stored") continue;
        job.file = state;
        lost.push(job.id);
      }
      return lost;
    },
    async renew(org, kind, id, until) {
      const { imports, exports } = of(org);
      change<{ until: number }>(kind === "import" ? imports : exports, id, (entry) => {
        if (entry.until) entry.until = until.getTime();
      });
    },
    async expire(org, since, exportsSince) {
      const { imports, exports } = of(org);
      const old = (job: { createdAt: string }, limit: Date) =>
        Date.parse(job.createdAt) <= limit.getTime();
      for (const [id, { job }] of imports) if (old(job, since)) imports.delete(id);
      for (const [id, { job }] of exports)
        if (old(job, exportsSince)) exports.delete(id);
        else if (old(job, since) && job.file === "stored") job.file = "expired";
    },
  };
}
