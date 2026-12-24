import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { defaultAttachmentsRoot } from "../attachments/local-disk-blob-store";
import { ConflictError, errorText, ForbiddenError, isAppError, NotFoundError } from "../errors";
import { zonedDay } from "../format";
import {
  type Job,
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
} from "../jobs";
import { getNotificationService } from "../notifications";
import {
  assertNotSandbox,
  getOrganizationTimeZone,
  type OrgContext,
  organizationOwner,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { type BackupPart, type BackupSource, writeBackup } from "./backup-content";
import {
  type BackupScheduleInput,
  nextBackupAfter,
  validateBackupSchedule,
} from "./backup-schedule";

/** Backups of a whole organization; the decisions behind them are in ADR 0033. */
export const BACKUP_JOB_KIND = "data_backup";
export const backupJobDefinitions: readonly JobDefinition[] = [
  { kind: BACKUP_JOB_KIND, version: 1, referenceKeys: ["backupId"], retrySafe: true },
];

/** As in the reference: the links work for seven days. */
export const BACKUP_DAYS = 7;
/** Older ones give up their place on the disk before their seven days end. */
export const KEPT_BACKUPS = 5;
const LOG_ROWS = 50;
const DAY_MS = 86_400_000;

export type BackupStatus = "queued" | "running" | "ready" | "failed" | "expired";
export type BackupLogEvent =
  | "scheduled"
  | "stopped"
  | "requested"
  | "ready"
  | "failed"
  | "skipped"
  | "downloaded"
  | "expired";

export interface Backup {
  id: string;
  origin: "now" | "schedule";
  status: BackupStatus;
  requestedBy: string;
  requestedAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  recordCount: number | null;
  fileCount: number | null;
  missingFiles: number;
  parts: BackupPart[];
}
export interface BackupSchedule extends BackupScheduleInput {
  nextRunAt: string;
  createdBy: string;
}
export interface BackupOverview {
  schedule: BackupSchedule | null;
  backups: Backup[];
  log: {
    id: string;
    at: string;
    event: BackupLogEvent;
    actorId: string | null;
    detail: string | null;
  }[];
}

export interface BackupDeps {
  jobQueue: JobQueue;
  /** Where the archives lie; next to the attachments when not set. Never a public folder. */
  root?: string;
  now?: () => Date;
  /** Reads the organization for the job; `userId` is who asked, for the language of the headings. */
  source: (ctx: OrgContext) => Promise<BackupSource>;
}

export const defaultBackupsRoot = () =>
  process.env.MEP_BACKUPS_DIR || path.join(path.dirname(defaultAttachmentsRoot()), "backups");

type Row = Record<string, unknown>;
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
const numberOf = (value: unknown) => (value === null ? null : Number(value));

const backupOf = (row: Row): Backup => ({
  id: String(row.id),
  origin: row.origin as Backup["origin"],
  status: row.status as BackupStatus,
  requestedBy: String(row.requested_by),
  requestedAt: iso(row.requested_at) ?? "",
  finishedAt: iso(row.finished_at),
  expiresAt: iso(row.expires_at),
  recordCount: numberOf(row.record_count),
  fileCount: numberOf(row.file_count),
  missingFiles: Number(row.missing_files),
  parts: row.parts as BackupPart[],
});
const scheduleOf = (row: Row): BackupSchedule => ({
  frequency: row.frequency as BackupSchedule["frequency"],
  weekday: numberOf(row.weekday),
  monthDay: numberOf(row.month_day),
  monthWeek: numberOf(row.month_week),
  nextRunAt: iso(row.next_run_at) ?? "",
  createdBy: String(row.created_by),
});

/**
 * The administrator profile only, as in the reference: a backup holds every record, whatever a
 * role or the sharing rules would show.
 */
async function requireAdministrator(tx: Transaction, ctx: OrgContext): Promise<void> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM memberships
    WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND role = 'admin'`);
  if (!rows.length) throw new ForbiddenError(undefined, "permission_denied");
}
const asAdministrator = <T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> =>
  withOrg(ctx, async (tx) => {
    await requireAdministrator(tx, ctx);
    return work(tx);
  });

const note = (
  tx: Transaction,
  orgId: string,
  event: BackupLogEvent,
  at: Date,
  actorId: string | null = null,
  detail: string | null = null,
) =>
  tx.execute(sql`
    INSERT INTO data_backup_log (organization_id, occurred_at, event, actor_id, detail)
    VALUES (${orgId}, ${at.toISOString()}, ${event}, ${actorId}, ${detail})`);

/** A backup holds every value as it is, so it is not for somebody who only sees a mask of one. */
async function assertSeesAll(ctx: OrgContext): Promise<void> {
  const { masks } = await getAccessSnapshot(ctx);
  for (const own of masks?.values() ?? [])
    for (const { open } of own.values())
      if (!open)
        throw new ForbiddenError(
          errorText(
            "backupMasked",
            "A backup holds every value unmasked, and some fields are masked for you.",
          ),
        );
}

export function createBackupService(deps: BackupDeps) {
  const now = () => deps.now?.() ?? new Date();
  const root = () => path.resolve(deps.root ?? defaultBackupsRoot());
  const folderOf = (orgId: string) => path.join(root(), orgId);

  /** Adds a backup and its job in one transaction; null while another one is under way. */
  async function add(
    tx: Transaction,
    orgId: string,
    origin: Backup["origin"],
    userId: string,
  ): Promise<string | null> {
    const { rows } = await tx.execute(sql`
      INSERT INTO data_backups (organization_id, origin, requested_by, requested_at)
      VALUES (${orgId}, ${origin}, ${userId}, ${now().toISOString()})
      ON CONFLICT DO NOTHING RETURNING id`);
    const id = rows[0]?.id as string | undefined;
    if (!id) return null;
    await deps.jobQueue.enqueue(
      { organizationId: orgId },
      {
        kind: BACKUP_JOB_KIND,
        payloadVersion: 1,
        payload: { backupId: id },
        idempotencyKey: jobKey("backup", id),
      },
    );
    return id;
  }

  const announce = async (
    tx: Transaction,
    orgId: string,
    requestedBy: string,
    outcome: "ready" | "failed",
  ) => {
    const owner = await organizationOwner(orgId);
    await getNotificationService().notify(tx, orgId, {
      recipients: [requestedBy, ...(owner ? [owner] : [])],
      kind: "data_backup",
      subject: { outcome },
      actorUserId: null,
    });
  };

  async function finish(
    orgId: string,
    id: string,
    outcome: "ready" | "failed",
    set: ReturnType<typeof sql>,
    detail: string | null,
  ): Promise<void> {
    await withOrg(systemOrgContext(orgId), async (tx) => {
      const { rows } = await tx.execute(sql`
        UPDATE data_backups SET status = ${outcome}, finished_at = ${now().toISOString()}, ${set}
        WHERE organization_id = ${orgId} AND id = ${id} AND status IN ('queued', 'running')
        RETURNING requested_by`);
      if (!rows[0]) return;
      await note(tx, orgId, outcome, now(), null, detail);
      await announce(tx, orgId, String(rows[0].requested_by), outcome);
    });
  }

  return {
    async overview(ctx: OrgContext): Promise<BackupOverview> {
      return asAdministrator(ctx, async (tx) => {
        const schedule = await tx.execute(
          sql`SELECT * FROM data_backup_schedules WHERE organization_id = ${ctx.orgId}`,
        );
        const backups = await tx.execute(sql`
          SELECT * FROM data_backups WHERE organization_id = ${ctx.orgId}
          ORDER BY requested_at DESC, id DESC LIMIT 10`);
        const log = await tx.execute(sql`
          SELECT * FROM data_backup_log WHERE organization_id = ${ctx.orgId}
          ORDER BY occurred_at DESC, id DESC LIMIT ${LOG_ROWS}`);
        const time = now().toISOString();
        return {
          schedule: schedule.rows[0] ? scheduleOf(schedule.rows[0] as Row) : null,
          backups: (backups.rows as Row[]).map(backupOf).map((backup) =>
            // The files go with the next pass of the server; the link ends now.
            backup.status === "ready" && (backup.expiresAt ?? "") <= time
              ? { ...backup, status: "expired" as const }
              : backup,
          ),
          log: (log.rows as Row[]).map((row) => ({
            id: String(row.id),
            at: iso(row.occurred_at) ?? "",
            event: row.event as BackupLogEvent,
            actorId: row.actor_id === null ? null : String(row.actor_id),
            detail: row.detail === null ? null : String(row.detail),
          })),
        };
      });
    },

    async start(ctx: OrgContext): Promise<string> {
      await assertSeesAll(ctx);
      await assertNotSandbox(ctx.orgId);
      return asAdministrator(ctx, async (tx) => {
        const id = await add(tx, ctx.orgId, "now", ctx.userId);
        if (!id)
          throw new ConflictError(
            errorText(
              "backupPending",
              "A backup is already being prepared. Wait until it is done.",
            ),
          );
        await note(tx, ctx.orgId, "requested", now(), ctx.userId);
        return id;
      });
    },

    async schedule(ctx: OrgContext, raw: BackupScheduleInput): Promise<void> {
      await assertNotSandbox(ctx.orgId);
      const input = validateBackupSchedule(raw);
      const next = nextBackupAfter(input, now(), await getOrganizationTimeZone(ctx.orgId));
      await asAdministrator(ctx, async (tx) => {
        await tx.execute(sql`
          INSERT INTO data_backup_schedules
            (organization_id, frequency, weekday, month_day, month_week, next_run_at, created_by)
          VALUES (${ctx.orgId}, ${input.frequency}, ${input.weekday}, ${input.monthDay},
            ${input.monthWeek}, ${next.toISOString()}, ${ctx.userId})
          ON CONFLICT (organization_id) DO UPDATE SET frequency = excluded.frequency,
            weekday = excluded.weekday, month_day = excluded.month_day,
            month_week = excluded.month_week, next_run_at = excluded.next_run_at,
            created_by = excluded.created_by, created_at = now()`);
        await note(tx, ctx.orgId, "scheduled", now(), ctx.userId, input.frequency);
      });
    },

    /** Ends the schedule; a backup that is already being written or waits for download stays. */
    async stop(ctx: OrgContext): Promise<boolean> {
      return asAdministrator(ctx, async (tx) => {
        const { rowCount } = await tx.execute(
          sql`DELETE FROM data_backup_schedules WHERE organization_id = ${ctx.orgId}`,
        );
        if (rowCount) await note(tx, ctx.orgId, "stopped", now(), ctx.userId);
        return Boolean(rowCount);
      });
    },

    /** One archive of a finished backup. Rights and expiry are checked at every download. */
    async download(
      ctx: OrgContext,
      id: string,
      number: number,
    ): Promise<{ fileName: string; size: number; body: ReadableStream<Uint8Array> }> {
      const missing = () =>
        new NotFoundError(errorText("backupGone", "This backup is not available any more."));
      await assertSeesAll(ctx);
      const found = await asAdministrator(ctx, async (tx) => {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
        const { rows } = await tx.execute(sql`
          SELECT * FROM data_backups
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND status = 'ready'
            AND expires_at > ${now().toISOString()}`);
        return rows[0] ? backupOf(rows[0] as Row) : undefined;
      });
      const part = Number.isInteger(number) ? found?.parts[number - 1] : undefined;
      if (!found || !part) throw missing();
      const file = await open(path.join(folderOf(ctx.orgId), found.id, part.file), "r").catch(
        (error: NodeJS.ErrnoException) => {
          throw error.code === "ENOENT" ? missing() : error;
        },
      );
      try {
        const { size } = await file.stat();
        const day = zonedDay(new Date(found.requestedAt), await getOrganizationTimeZone(ctx.orgId));
        const place = found.parts.filter(({ kind }) => kind === part.kind).indexOf(part) + 1;
        const fileName = `CRM_${part.kind === "data" ? "Data" : "Attachments"}_${day}_${place}.zip`;
        await withOrg(ctx, (tx) => note(tx, ctx.orgId, "downloaded", now(), ctx.userId, fileName));
        return {
          fileName,
          size,
          body: Readable.toWeb(file.createReadStream()) as unknown as ReadableStream<Uint8Array>,
        };
      } catch (error) {
        await file.close().catch(() => undefined);
        throw error;
      }
    },

    /** Starts the scheduled backup once its time has come. Safe to repeat, also after a restart. */
    async runDue(orgId: string): Promise<void> {
      const timeZone = await getOrganizationTimeZone(orgId);
      await withOrg(systemOrgContext(orgId), async (tx) => {
        const { rows } = await tx.execute(sql`
          SELECT * FROM data_backup_schedules
          WHERE organization_id = ${orgId} AND next_run_at <= ${now().toISOString()} FOR UPDATE`);
        if (!rows[0]) return;
        const schedule = scheduleOf(rows[0] as Row);
        const id = await add(tx, orgId, "schedule", schedule.createdBy);
        await note(tx, orgId, id ? "requested" : "skipped", now());
        const next = nextBackupAfter(schedule, now(), timeZone, new Date(schedule.nextRunAt));
        await tx.execute(sql`
          UPDATE data_backup_schedules SET next_run_at = ${next.toISOString()}
          WHERE organization_id = ${orgId}`);
      });
    },

    /** Ends backups whose days are over and removes every folder that belongs to none. */
    async clean(orgId: string): Promise<void> {
      const folder = folderOf(orgId);
      // Read first: a backup that begins from now on is in neither list and keeps its folder.
      const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      const kept = await withOrg(systemOrgContext(orgId), async (tx) => {
        const { rows } = await tx.execute(sql`
          UPDATE data_backups b SET status = 'expired'
          WHERE b.organization_id = ${orgId} AND b.status = 'ready'
            AND (b.expires_at <= ${now().toISOString()} OR b.id NOT IN (
              SELECT n.id FROM data_backups n
              WHERE n.organization_id = ${orgId} AND n.status = 'ready'
              ORDER BY n.requested_at DESC, n.id DESC LIMIT ${KEPT_BACKUPS}))
          RETURNING b.id`);
        for (const _ of rows) await note(tx, orgId, "expired", now());
        const left = await tx.execute(sql`
          SELECT id FROM data_backups
          WHERE organization_id = ${orgId} AND status IN ('queued', 'running', 'ready')`);
        return new Set(left.rows.map((row) => String(row.id)));
      });
      for (const name of names)
        if (!kept.has(name.split(".")[0] ?? ""))
          await rm(path.join(folder, name), { recursive: true, force: true });
    },

    handler(): JobHandler {
      const idOf = (job: Job) => job.payload.backupId ?? "";
      const read = (orgId: string, id: string) =>
        withOrg(systemOrgContext(orgId), async (tx) => {
          const { rows } = await tx.execute(sql`
            UPDATE data_backups SET status = 'running'
            WHERE organization_id = ${orgId} AND id = ${id} AND status IN ('queued', 'running')
            RETURNING *`);
          return rows[0] ? backupOf(rows[0] as Row) : undefined;
        });
      /** What an earlier try left behind. */
      const clear = async (orgId: string, id: string) => {
        const names = await readdir(folderOf(orgId)).catch(() => []);
        for (const name of names)
          if (name.split(".")[0] === id)
            await rm(path.join(folderOf(orgId), name), { recursive: true, force: true });
      };
      return {
        kind: BACKUP_JOB_KIND,
        version: 1,
        isCurrent: async ({ organizationId, job }) =>
          Boolean(await read(organizationId, idOf(job))),
        async run(context) {
          const orgId = context.organizationId;
          const id = idOf(context.job);
          const backup = await read(orgId, id);
          if (!backup) return;
          // Written from the start again after a restart: the records have moved on since.
          await clear(orgId, id);
          const draft = path.join(folderOf(orgId), `${id}.${context.fence.leaseToken}`);
          await mkdir(draft, { recursive: true, mode: 0o700 });
          try {
            const source = await deps.source(systemOrgContext(orgId, backup.requestedBy));
            const result = await writeBackup(source, draft, {
              at: now(),
              signal: context.signal,
              checkpoint: () => context.checkpoint(),
            });
            await context.checkpoint();
            await rename(draft, path.join(folderOf(orgId), id));
            await finish(
              orgId,
              id,
              "ready",
              sql`expires_at = ${new Date(now().getTime() + BACKUP_DAYS * DAY_MS).toISOString()},
                record_count = ${result.recordCount}, file_count = ${result.fileCount},
                missing_files = ${result.missingFiles}, parts = ${JSON.stringify(result.parts)}::jsonb`,
              null,
            );
          } catch (error) {
            await rm(draft, { recursive: true, force: true }).catch(() => undefined);
            if (context.signal.aborted) throw error;
            console.error("Backup failed", isAppError(error) ? error.message : error);
            // A full disk does not get better by filling it again.
            if ((error as NodeJS.ErrnoException).code === "ENOSPC")
              throw new JobExecutionError({ code: "permanent", retryable: false });
            throw error;
          }
        },
        async onFailed(job) {
          await finish(job.organizationId, idOf(job), "failed", sql`parts = '[]'::jsonb`, null);
          await clear(job.organizationId, idOf(job));
        },
      };
    },
  };
}
export type BackupService = ReturnType<typeof createBackupService>;
