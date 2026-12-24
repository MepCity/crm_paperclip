import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { sql } from "drizzle-orm";
import { closedModules } from "../access";
import { ZipWriter } from "../data-admin/zip-writer";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  parseInput,
} from "../errors";
import {
  type Job,
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
} from "../jobs";
import { getNotificationService } from "../notifications";
import { memberContext, type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import { defaultExportsRoot, MERGE_PREFIX } from "../transfer/disk-export-files";
import { turnTaker } from "../turns";
import { PdfJoiner } from "./join-pdf";
import {
  type DocumentMerge,
  MERGE_HOURS,
  MERGE_INLINE_RECORDS,
  MERGE_MAX_BYTES,
  MERGE_MAX_OPEN,
  type MergeProblem,
  mergeInputSchema,
} from "./model";

export const MERGE_JOB_KIND = "document_merge";
export const mergeJobDefinitions: readonly JobDefinition[] = [
  { kind: MERGE_JOB_KIND, version: 1, referenceKeys: ["mergeId"], retrySafe: true },
];
const HOUR_MS = 3_600_000;
const PART = ".part";

/** One filled document. `name` has no ending. */
export interface MergedDocument {
  name: string;
  bytes: Buffer;
}
/** What a merge reads and writes with the rights of the person who asked for it. */
export interface MergeSource {
  /** Name of the template: what the joined file is called. */
  name: string;
  language: string;
  /** Null for a record that is not there for this person, or that may not be handed out. */
  document: (recordId: string) => Promise<MergedDocument | null>;
  attach: (recordId: string, document: MergedDocument) => Promise<void>;
  /** Called once a file is there. */
  used: () => Promise<void>;
}
export interface MergeDeps {
  jobQueue: JobQueue;
  /** Checks the rights as well; it is asked again when the job begins. */
  source: (
    ctx: OrgContext,
    merge: { module: string; templateId: string; records: number; attach: boolean },
  ) => Promise<MergeSource>;
  /** Where the files lie; with the exports when not set. Never a public folder. */
  root?: string;
  now?: () => Date;
  maxBytes?: number;
}

type Row = Record<string, unknown>;
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const mergeOf = (row: Row): DocumentMerge => ({
  id: String(row.id),
  module: String(row.module),
  status: row.status as DocumentMerge["status"],
  output: row.output as DocumentMerge["output"],
  total: listOf(row.record_ids).length,
  done: Number(row.done_count),
  skipped: Number(row.skipped_count),
  attached: listOf(row.attached_ids).length,
  fileName: row.file_name === null ? null : String(row.file_name),
  size: row.byte_size === null ? null : Number(row.byte_size),
  problem: row.problem as MergeProblem | null,
});

/** The run ended early for a reason its row can name. */
class MergeStopped extends Error {
  constructor(readonly problem: MergeProblem | "gone") {
    super(problem);
  }
}

/** A name every system can store; the browser's own rules remove the rest. */
export const safeFileName = (name: string, fallback: string): string =>
  name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is removed.
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120)
    .trim() || fallback;

export function createDocumentMergeService(deps: MergeDeps) {
  const now = () => deps.now?.() ?? new Date();
  const maxBytes = deps.maxBytes ?? MERGE_MAX_BYTES;
  const folderOf = (orgId: string) =>
    path.join(path.resolve(/* turbopackIgnore: true */ deps.root ?? defaultExportsRoot()), orgId);
  const placeOf = (orgId: string, merge: Pick<DocumentMerge, "id" | "output">) =>
    path.join(
      /* turbopackIgnore: true */ folderOf(orgId),
      `${MERGE_PREFIX}${merge.id}.${merge.output}`,
    );

  const read = (ctx: OrgContext, id: string) =>
    withOrg(ctx, async (tx) => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
      const { rows } = await tx.execute(sql`SELECT * FROM document_merges
        WHERE organization_id = ${ctx.orgId} AND id = ${id} AND created_by = ${ctx.userId}
          AND expires_at > ${now().toISOString()}`);
      return rows[0] ? mergeOf(rows[0] as Row) : undefined;
    });
  async function mine(ctx: OrgContext, id: string): Promise<DocumentMerge> {
    const merge = await read(ctx, id);
    // A file made in a team module goes with the place in it (ADR 0046).
    if (merge && !(await closedModules(ctx)).has(merge.module)) return merge;
    throw new NotFoundError(
      errorText("mergeGone", "This document is not available any more. Create it again."),
    );
  }

  /** The end of a run; false when its row is gone or another try has ended it. */
  const finish = (
    orgId: string,
    id: string,
    result: { fileName: string; size: number } | { problem: MergeProblem },
    announce: boolean,
  ): Promise<boolean> =>
    withOrg(systemOrgContext(orgId), async (tx) => {
      const done = "size" in result;
      const { rows } = await tx.execute(sql`
        UPDATE document_merges SET
          status = ${done ? "ready" : "failed"},
          file_name = ${done ? result.fileName : null}, byte_size = ${done ? result.size : null},
          problem = ${done ? null : result.problem},
          expires_at = ${new Date(now().getTime() + MERGE_HOURS * HOUR_MS).toISOString()}
        WHERE organization_id = ${orgId} AND id = ${id} AND status IN ('queued', 'running')
        RETURNING created_by, module, file_name`);
      const [row] = rows as Row[];
      if (row && announce)
        await getNotificationService().notify(tx, orgId, {
          recipients: [String(row.created_by)],
          kind: "document_merge",
          subject: {
            outcome: done ? "ready" : "failed",
            mergeId: id,
            mergeModule: String(row.module),
            ...(done ? { title: result.fileName } : {}),
          },
          actorUserId: null,
        });
      return Boolean(row);
    });

  /** Writes the file of one run, record after record. A run that begins again starts a new file. */
  async function write(
    ctx: OrgContext,
    row: Row,
    { signal, checkpoint }: { signal?: AbortSignal; checkpoint?: () => Promise<unknown> } = {},
  ): Promise<{ fileName: string; size: number }> {
    const merge = mergeOf(row);
    const ids = listOf(row.record_ids);
    const source = await deps.source(ctx, {
      module: merge.module,
      templateId: String(row.template_id),
      records: ids.length,
      attach: row.attach === true,
    });
    const attached = new Set(listOf(row.attached_ids));
    const final = placeOf(ctx.orgId, merge);
    // The dot keeps unfinished files out of a backup of the installation.
    const part = path.join(
      /* turbopackIgnore: true */ folderOf(ctx.orgId),
      `.${MERGE_PREFIX}${merge.id}.${crypto.randomUUID()}${PART}`,
    );
    await mkdir(folderOf(ctx.orgId), { recursive: true, mode: 0o700 });
    const target = merge.output === "zip" ? await zipTarget(part, now()) : await pdfTarget(part);
    const turn = turnTaker();
    let skipped = 0;
    try {
      for (const [index, id] of ids.entries()) {
        signal?.throwIfAborted();
        await checkpoint?.();
        const document = await source.document(id);
        if (document) {
          await target.add(document);
          if (target.bytes() > maxBytes) throw new MergeStopped("too_large");
          if (row.attach === true && !attached.has(id)) {
            await source.attach(id, document);
            attached.add(id);
          }
        } else skipped += 1;
        const { rowCount } = await withOrg(ctx, (tx) =>
          tx.execute(sql`UPDATE document_merges SET done_count = ${index + 1},
              skipped_count = ${skipped}, attached_ids = ${JSON.stringify([...attached])}::jsonb
            WHERE organization_id = ${ctx.orgId} AND id = ${merge.id} AND status = 'running'`),
        );
        if (!rowCount) throw new MergeStopped("gone");
        await turn();
      }
      if (skipped === ids.length) throw new MergeStopped("empty");
      await target.finish({ title: source.name, language: source.language });
      const { size } = await stat(part);
      await rename(part, final);
      await source.used();
      const base = ids.length === 1 ? (target.first() ?? source.name) : source.name;
      return { fileName: `${safeFileName(base, "document")}.${merge.output}`, size };
    } catch (error) {
      await target.abort();
      await rm(part, { force: true });
      throw error;
    }
  }

  const problemOf = (error: unknown): MergeProblem | null =>
    error instanceof MergeStopped
      ? error.problem === "gone"
        ? "failed"
        : error.problem
      : error instanceof ForbiddenError || error instanceof NotFoundError
        ? "not_allowed"
        : null;

  return {
    /** Starts a merge. A short one is done when this returns, a longer one goes on without it. */
    async start(ctx: OrgContext, input: unknown): Promise<DocumentMerge> {
      const { module, templateId, recordIds, output, attach } = parseInput(mergeInputSchema, input);
      // Says at once what the person may not do.
      await deps.source(ctx, { module, templateId, records: recordIds.length, attach });
      const inline = recordIds.length <= MERGE_INLINE_RECORDS;
      const at = now();
      const row = await withOrg(ctx, async (tx) => {
        // Two starts at the same moment count each other.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(
          hashtextextended(${`document_merges:${ctx.orgId}:${ctx.userId}`}, 0))`);
        // One that a restart cut off in the middle of a request is not under way any more.
        const running = await tx.execute(sql`SELECT count(*)::int AS open FROM document_merges
          WHERE organization_id = ${ctx.orgId} AND created_by = ${ctx.userId}
            AND status IN ('queued', 'running')
            AND (jsonb_array_length(record_ids) > ${MERGE_INLINE_RECORDS}
              OR created_at > ${new Date(at.getTime() - HOUR_MS / 12).toISOString()})`);
        if (Number(running.rows[0]?.open) >= MERGE_MAX_OPEN)
          throw new ConflictError(
            errorText(
              "mergesPending",
              "Your other documents are still being prepared. Wait until one of them is done.",
            ),
          );
        const { rows } = await tx.execute(sql`
          INSERT INTO document_merges (organization_id, created_by, module, template_id, record_ids,
            output, attach, status, created_at, expires_at)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${templateId},
            ${JSON.stringify(recordIds)}::jsonb, ${output}, ${attach},
            ${inline ? "running" : "queued"}, ${at.toISOString()},
            ${new Date(at.getTime() + MERGE_HOURS * HOUR_MS).toISOString()})
          RETURNING *`);
        const created = rows[0] as Row;
        if (!inline)
          await deps.jobQueue.enqueue(
            { organizationId: ctx.orgId },
            {
              kind: MERGE_JOB_KIND,
              payloadVersion: 1,
              payload: { mergeId: String(created.id) },
              idempotencyKey: jobKey("merge", String(created.id)),
            },
          );
        return created;
      });
      const id = String(row.id);
      if (inline)
        try {
          if (!(await finish(ctx.orgId, id, await write(ctx, row), false)))
            await rm(placeOf(ctx.orgId, mergeOf(row)), { force: true });
        } catch (error) {
          await finish(ctx.orgId, id, { problem: problemOf(error) ?? "failed" }, false);
          if (!problemOf(error)) throw error;
        }
      return mine(ctx, id);
    },

    /** How far a merge is; only for the person who started it. */
    get: mine,

    async file(
      ctx: OrgContext,
      id: string,
    ): Promise<{ merge: DocumentMerge; size: number; body: ReadableStream<Uint8Array> }> {
      const merge = await mine(ctx, id);
      const place = placeOf(ctx.orgId, merge);
      const info =
        merge.status === "ready"
          ? await stat(/* turbopackIgnore: true */ place).catch(() => null)
          : null;
      if (!info)
        throw new NotFoundError(
          errorText("mergeGone", "This document is not available any more. Create it again."),
        );
      return {
        merge,
        size: info.size,
        body: Readable.toWeb(
          createReadStream(/* turbopackIgnore: true */ place),
        ) as unknown as ReadableStream<Uint8Array>,
      };
    },

    /** Removes what is over, and every file that belongs to no run. */
    async clean(orgId: string): Promise<void> {
      const folder = folderOf(orgId);
      // Read first: the file of a run that ends from now on is not in this list.
      const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      const kept = await withOrg(systemOrgContext(orgId), async (tx) => {
        await tx.execute(sql`DELETE FROM document_merges
          WHERE organization_id = ${orgId} AND expires_at <= ${now().toISOString()}`);
        const { rows } =
          await tx.execute(sql`SELECT id FROM document_merges WHERE organization_id = ${orgId}
            AND status IN ('queued', 'running', 'ready')`);
        return new Set(rows.map((row) => String(row.id)));
      });
      for (const name of names) {
        const own = /^\.?merge-([0-9a-f-]{36})\./.exec(name);
        if (own?.[1] && !kept.has(own[1])) await rm(path.join(folder, name), { force: true });
      }
    },

    handler(): JobHandler {
      const idOf = (job: Job) => job.payload.mergeId ?? "";
      const begin = (orgId: string, id: string) =>
        withOrg(systemOrgContext(orgId), async (tx) => {
          const { rows } = await tx.execute(sql`
            UPDATE document_merges SET status = 'running', done_count = 0, skipped_count = 0
            WHERE organization_id = ${orgId} AND id = ${id} AND status IN ('queued', 'running')
            RETURNING *`);
          return rows[0] as Row | undefined;
        });
      return {
        kind: MERGE_JOB_KIND,
        version: 1,
        isCurrent: ({ organizationId: orgId, job }) =>
          withOrg(systemOrgContext(orgId), async (tx) => {
            const { rowCount } = await tx.execute(sql`SELECT 1 FROM document_merges
              WHERE organization_id = ${orgId} AND id = ${idOf(job)}
                AND status IN ('queued', 'running')`);
            return Boolean(rowCount);
          }),
        async run({ organizationId: orgId, job, signal, checkpoint }) {
          const id = idOf(job);
          const row = await begin(orgId, id);
          if (!row) return;
          const ctx = await memberContext(orgId, String(row.created_by));
          if (!ctx) return;
          try {
            const file = await write(ctx, row, { signal, checkpoint: () => checkpoint() });
            // Erased while the last lines were written.
            if (!(await finish(orgId, id, file, true)))
              await rm(placeOf(orgId, mergeOf(row)), { force: true });
          } catch (error) {
            if (signal.aborted) throw error;
            const problem = problemOf(error);
            if (problem) {
              await finish(orgId, id, { problem }, true);
              return;
            }
            console.error("Mail merge failed", isAppError(error) ? error.message : error);
            // A full disk does not get better by filling it again.
            if ((error as NodeJS.ErrnoException).code === "ENOSPC")
              throw new JobExecutionError({ code: "permanent", retryable: false });
            throw error;
          }
        },
        async onFailed(job) {
          await finish(job.organizationId, idOf(job), { problem: "failed" }, true);
        },
      };
    },
  };
}
export type DocumentMergeService = ReturnType<typeof createDocumentMergeService>;

interface Target {
  add: (document: MergedDocument) => Promise<void>;
  bytes: () => number;
  /** Name of the first document. */
  first: () => string | undefined;
  finish: (about: { title: string; language: string }) => Promise<void>;
  abort: () => Promise<void>;
}

async function pdfTarget(place: string): Promise<Target> {
  const file = await open(place, "wx", 0o600);
  const joiner = new PdfJoiner(async (bytes) => {
    await file.writeFile(bytes);
  });
  let first: string | undefined;
  return {
    async add({ name, bytes }) {
      first ??= name;
      await joiner.add(bytes);
    },
    bytes: () => joiner.bytes,
    first: () => first,
    async finish(about) {
      await joiner.finish(about);
      await file.close();
    },
    abort: () => file.close().catch(() => undefined),
  };
}

async function zipTarget(place: string, at: Date): Promise<Target> {
  const zip = await ZipWriter.create(place, at);
  const names = new Set<string>();
  let first: string | undefined;
  return {
    async add({ name, bytes }) {
      first ??= name;
      const base = safeFileName(name, "document");
      let own = base;
      // Two people can have the same name; some systems do not tell capitals apart.
      for (let count = 2; names.has(own.toLowerCase()); count += 1) own = `${base} (${count})`;
      names.add(own.toLowerCase());
      await zip.add(`${own}.pdf`, [bytes]);
    },
    bytes: () => zip.bytes,
    first: () => first,
    async finish() {
      await zip.finish();
    },
    abort: () => zip.abort(),
  };
}
