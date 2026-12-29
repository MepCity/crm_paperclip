import { type SQL, sql } from "drizzle-orm";
import { exactOrNull, isoOrNull, isUuid, rowsOf } from "../approvals/shared";
import { isDatabaseFailure } from "../database-failure";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { type JobDefinition, type JobQueue, jobKey } from "../jobs";
import { countMassMail, wroteTo } from "../mass-mail";
import { isRestricted } from "../records/restrictions";
import { getOrganizationTimeZone, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  MACRO_RECORDS,
  MACRO_RUN_DAYS,
  type Macro,
  type MacroAction,
  type MacroInput,
  type MacroMailState,
  type MacroReason,
  type MacroResult,
  type MacroRun,
  type MacroRunRecord,
  type MacroRunStatus,
  type MacroShare,
  type MacroStop,
  type MacroVisibility,
} from "./model";

export * from "./model";

/**
 * Macros (ADR 0055): what is stored about them, whom they are shared with, and how far each run
 * is. The application does the actions with the rights of whoever runs the macro.
 */
export const MACRO_RUN_JOB_KIND = "macro_run";
export const macroJobDefinitions: readonly JobDefinition[] = [
  // Safe to run again: every action that was done is marked in the transaction that did it.
  { kind: MACRO_RUN_JOB_KIND, version: 1, referenceKeys: ["runId"], retrySafe: true },
];

/**
 * Why a write of a macro was refused. An outage is no answer: it is thrown on, so that the run is
 * taken up again.
 */
export function macroRefusal(error: unknown): MacroReason {
  if (!isAppError(error)) {
    if (isDatabaseFailure(error)) throw error;
    console.error("macros: an action failed", error);
    return "error";
  }
  if (error.code.startsWith("record_locked")) return isRestricted(error) ? "restricted" : "locked";
  switch (error.code) {
    case "permission_denied":
    case "forbidden":
      return "no_edit";
    case "field_forbidden":
      return "no_field";
    case "not_found":
      return "not_visible";
    default:
      return "refused";
  }
}

/** What of the reader decides which macros they see. */
export interface MacroReader {
  admin: boolean;
  groupIds: readonly string[];
}

type Row = Record<string, unknown>;
const macroOf = (row: Row): Macro => ({
  id: String(row.id),
  module: String(row.module),
  name: String(row.name),
  description: String(row.description),
  actions: row.actions as MacroAction[],
  visibility: row.visibility as MacroVisibility,
  createdBy: String(row.created_by),
  createdAt: isoOrNull(row.created_at) ?? "",
  modifiedAt: isoOrNull(row.modified_at) ?? "",
});
const runOf = (row: Row): MacroRun => ({
  id: String(row.id),
  macroId: row.macro_id === null ? null : String(row.macro_id),
  macroName: String(row.macro_name),
  module: String(row.module),
  actions: row.actions as MacroAction[],
  runBy: String(row.run_by),
  lentBy: String(row.lent_by),
  requestedAt: exactOrNull(row.created_at),
  status: row.status as MacroRunStatus,
  stopReason: row.stop_reason as MacroStop | null,
  createdAt: isoOrNull(row.created_at) ?? "",
  finishedAt: isoOrNull(row.finished_at),
  counts: {
    total: Number(row.total),
    waiting: Number(row.waiting),
    done: Number(row.total) - Number(row.waiting) - Number(row.with_problems),
    withProblems: Number(row.with_problems),
  },
});
const withCounts = sql`r.*, c.* FROM macro_runs r CROSS JOIN LATERAL (
  SELECT count(*)::int AS total, count(*) FILTER (WHERE x.state = 'waiting')::int AS waiting,
    count(*) FILTER (WHERE x.state = 'settled'
      AND jsonb_path_exists(x.results, '$.*.state ? (@ == "refused")'))::int AS with_problems
  FROM macro_run_records x
  WHERE x.organization_id = r.organization_id AND x.run_id = r.id) c`;

const uuids = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

export function createMacroStore(deps: { jobQueue: JobQueue; now?: () => Date }) {
  const now = () => deps.now?.() ?? new Date();
  const enqueue = (orgId: string, runId: string, again = "") =>
    deps.jobQueue.enqueue(
      { organizationId: orgId },
      {
        kind: MACRO_RUN_JOB_KIND,
        payloadVersion: 1,
        payload: { runId },
        idempotencyKey: jobKey("macro_run", runId, again),
        runAt: now().getTime(),
      },
    );

  /** Macros of other people that reach the reader. */
  const shared = ({ orgId, userId }: OrgContext, { groupIds }: MacroReader): SQL =>
    sql`(m.visibility = 'public' OR (m.visibility = 'shared' AND EXISTS (
      SELECT 1 FROM macro_shares s WHERE s.organization_id = ${orgId} AND s.macro_id = m.id
        AND (s.user_id = ${userId} OR s.role_id = (SELECT a.role_id FROM member_access a
            WHERE a.organization_id = ${orgId} AND a.user_id = ${userId})
          ${groupIds.length ? sql`OR s.group_id IN (${uuids(groupIds)})` : sql``}))))`;
  /** An administrator also finds the macros of people who left, to delete them. */
  const visible = (ctx: OrgContext, reader: MacroReader): SQL =>
    sql`(m.created_by = ${ctx.userId} OR ${shared(ctx, reader)}
      ${
        reader.admin
          ? sql`OR NOT EXISTS (SELECT 1 FROM memberships p
              WHERE p.organization_id = m.organization_id AND p.user_id = m.created_by)`
          : sql``
      })`;
  const find = async (
    tx: Transaction,
    ctx: OrgContext,
    reader: MacroReader,
    id: string,
    lock = sql``,
  ): Promise<Macro> => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT m.* FROM macros m WHERE m.organization_id = ${ctx.orgId}
            AND m.id = ${id} AND ${visible(ctx, reader)} ${lock}`),
        )
      : [];
    if (!row) throw new NotFoundError();
    return macroOf(row);
  };
  const share = async (
    tx: Transaction,
    orgId: string,
    id: string,
    { visibility, shares }: Pick<MacroInput, "visibility" | "shares">,
  ) => {
    await tx.execute(
      sql`DELETE FROM macro_shares WHERE organization_id = ${orgId} AND macro_id = ${id}`,
    );
    if (visibility !== "shared") return;
    const seen = new Set<string>();
    for (const { type, id: target } of shares) {
      if (seen.has(target)) continue;
      seen.add(target);
      const from = {
        user: sql`SELECT ${orgId}::uuid, ${id}::uuid, user_id FROM memberships
          WHERE organization_id = ${orgId} AND user_id = ${target}`,
        role: sql`SELECT ${orgId}::uuid, ${id}::uuid, id FROM access_roles
          WHERE organization_id = ${orgId} AND id = ${target} FOR KEY SHARE`,
        group: sql`SELECT ${orgId}::uuid, ${id}::uuid, id FROM access_groups
          WHERE organization_id = ${orgId} AND id = ${target}`,
      }[type];
      const added = await tx.execute(sql`INSERT INTO macro_shares
        (organization_id, macro_id, ${sql.identifier(`${type}_id`)}) ${from} RETURNING id`);
      if (!added.rows.length)
        throw new ValidationError({
          shares: [errorText("macroShareGone", "This person, role or group no longer exists.")],
        });
    }
  };
  const lockRun = async (tx: Transaction, orgId: string, id: string): Promise<Row | undefined> =>
    rowsOf(
      await tx.execute(sql`SELECT status, run_by FROM macro_runs
        WHERE organization_id = ${orgId} AND id::text = ${id} FOR UPDATE`),
    )[0];
  /** Adds to the results of a record that is still waiting. */
  const note = async (
    tx: Transaction,
    orgId: string,
    { runId, position }: { runId: string; position: number },
    results: Readonly<Record<number, MacroResult>>,
    more: { settled?: boolean; outboxId?: string } = {},
  ) =>
    tx.execute(sql`UPDATE macro_run_records
      SET results = results || ${JSON.stringify(results)}::jsonb,
        outbox_id = coalesce(${more.outboxId ?? null}, outbox_id),
        state = ${more.settled ? "settled" : "waiting"}
      WHERE organization_id = ${orgId} AND run_id::text = ${runId} AND position = ${position}
        AND state = 'waiting'`);

  return {
    async list(ctx: OrgContext, reader: MacroReader, module: string): Promise<Macro[]> {
      const rows = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT m.* FROM macros m WHERE m.organization_id = ${ctx.orgId}
            AND m.module = ${module} AND ${visible(ctx, reader)} ORDER BY lower(m.name), m.id`),
        ),
      );
      return rows.map(macroOf);
    },
    get: (ctx: OrgContext, reader: MacroReader, id: string): Promise<Macro> =>
      withOrg(ctx, (tx) => find(tx, ctx, reader, id)),
    async shares(ctx: OrgContext, id: string): Promise<(MacroShare & { name: string })[]> {
      const rows = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT coalesce(s.user_id, s.role_id, s.group_id) AS id,
              CASE WHEN s.user_id IS NOT NULL THEN 'user' WHEN s.role_id IS NOT NULL THEN 'role'
                ELSE 'group' END AS type, coalesce(u.name, r.name, g.name) AS name
            FROM macro_shares s LEFT JOIN users u ON u.id = s.user_id
            LEFT JOIN access_roles r ON r.organization_id = s.organization_id AND r.id = s.role_id
            LEFT JOIN access_groups g ON g.organization_id = s.organization_id AND g.id = s.group_id
            WHERE s.organization_id = ${ctx.orgId} AND s.macro_id::text = ${id}
            ORDER BY type DESC, lower(coalesce(u.name, r.name, g.name))`),
        ),
      );
      return rows.map((row) => ({
        type: row.type as MacroShare["type"],
        id: String(row.id),
        name: String(row.name),
      }));
    },

    /** The input was checked against the module and the rights of the person. */
    async create(ctx: OrgContext, module: string, input: MacroInput): Promise<string> {
      return withOrg(ctx, async (tx) => {
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO macros (organization_id, module, name, description,
              actions, visibility, created_by)
            VALUES (${ctx.orgId}, ${module}, ${input.name}, ${input.description},
              ${JSON.stringify(input.actions)}::jsonb, ${input.visibility}, ${ctx.userId})
            RETURNING id`),
        );
        const id = String(row?.id);
        await share(tx, ctx.orgId, id, input);
        return id;
      });
    },
    async update(ctx: OrgContext, reader: MacroReader, id: string, input: MacroInput) {
      await withOrg(ctx, async (tx) => {
        const macro = await find(tx, ctx, reader, id, sql`FOR UPDATE`);
        if (macro.createdBy !== ctx.userId) throw notYours();
        await tx.execute(sql`UPDATE macros SET name = ${input.name},
            description = ${input.description}, actions = ${JSON.stringify(input.actions)}::jsonb,
            visibility = ${input.visibility}, modified_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
        await share(tx, ctx.orgId, id, input);
      });
    },
    /** A run under way goes on: it has its own copy of the actions. */
    async remove(ctx: OrgContext, reader: MacroReader, id: string, creatorLeft: boolean) {
      await withOrg(ctx, async (tx) => {
        const macro = await find(tx, ctx, reader, id, sql`FOR UPDATE`);
        if (macro.createdBy !== ctx.userId && !(reader.admin && creatorLeft)) throw notYours();
        await tx.execute(
          sql`DELETE FROM macros WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        );
      });
    },

    async shareTargets(ctx: OrgContext) {
      return withOrg(ctx, async (tx) => {
        const read = async (query: SQL) =>
          rowsOf(await tx.execute(query)).map(({ id, name }) => ({
            id: String(id),
            name: String(name),
          }));
        return {
          users:
            await read(sql`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = ${ctx.orgId} ORDER BY lower(u.name), u.id`),
          roles: await read(sql`SELECT id, name FROM access_roles
            WHERE organization_id = ${ctx.orgId} ORDER BY lower(name), id`),
          groups: await read(sql`SELECT id, name FROM access_groups
            WHERE organization_id = ${ctx.orgId} ORDER BY lower(name), id`),
        };
      });
    },

    // ----- runs ------------------------------------------------------------

    async start(
      ctx: OrgContext,
      reader: MacroReader,
      id: string,
      records: readonly string[],
    ): Promise<string> {
      const ids = [...new Set(records)];
      if (!ids.length)
        throw new ValidationError({ ids: [errorText("macroNobody", "Choose a record first.")] });
      if (ids.length > MACRO_RECORDS)
        throw new ValidationError({
          ids: [
            errorText("macroTooMany", `A macro runs on at most ${MACRO_RECORDS} records at once.`, {
              max: MACRO_RECORDS,
            }),
          ],
        });
      return withOrg(ctx, async (tx) => {
        const macro = await find(tx, ctx, reader, id, sql`FOR SHARE`);
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO macro_runs (organization_id, macro_id, macro_name,
              module, actions, run_by, lent_by, status)
            VALUES (${ctx.orgId}, ${id}, ${macro.name}, ${macro.module},
              ${JSON.stringify(macro.actions)}::jsonb, ${ctx.userId}, ${macro.createdBy}, 'queued')
            RETURNING id`),
        );
        const runId = String(row?.id);
        await tx.execute(sql`INSERT INTO macro_run_records
            (organization_id, run_id, position, record_id)
          SELECT ${ctx.orgId}, ${runId}, x.position, x.id
          FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
            WITH ORDINALITY AS x(id, position)`);
        await enqueue(ctx.orgId, runId);
        return runId;
      });
    },
    async getRun(orgId: string, id: string): Promise<MacroRun> {
      const [row] = await withOrg(systemOrgContext(orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT ${withCounts}
            WHERE r.organization_id = ${orgId} AND r.id::text = ${id}`),
        ),
      );
      if (!row) throw new NotFoundError();
      return runOf(row);
    },
    /** The latest runs of the person. */
    async runs(ctx: OrgContext, module: string): Promise<MacroRun[]> {
      const rows = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT ${withCounts} WHERE r.organization_id = ${ctx.orgId}
            AND r.run_by = ${ctx.userId} AND r.module = ${module}
            ORDER BY r.created_at DESC, r.id DESC LIMIT 20`),
        ),
      );
      return rows.map(runOf);
    },
    async records(orgId: string, run: MacroRun, after: number, limit: number) {
      const rows = await withOrg(systemOrgContext(orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT r.position, r.record_id, r.state, r.results, r.outbox_id,
              o.status AS mail_status, o.last_error
            FROM macro_run_records r LEFT JOIN mail_outbox o
              ON o.organization_id = r.organization_id AND o.id = r.outbox_id
            WHERE r.organization_id = ${orgId} AND r.run_id::text = ${run.id}
              AND r.position > ${after} ORDER BY r.position LIMIT ${limit}`),
        ),
      );
      return rows.map((row): MacroRunRecord => {
        const results = row.results as Record<string, MacroResult>;
        const mail: MacroMailState =
          row.mail_status === "sent"
            ? "sent"
            : row.mail_status === "queued" || row.mail_status === "sending"
              ? "queued"
              : "not_sent";
        return {
          position: Number(row.position),
          recordId: row.record_id === null ? null : String(row.record_id),
          settled: row.state === "settled",
          results: run.actions.map((_, index) => results[index] ?? null),
          mail:
            row.outbox_id === null
              ? null
              : {
                  state: mail,
                  reason: mail === "not_sent" ? ((row.last_error as string | null) ?? null) : null,
                },
        };
      });
    },

    /** False when it was stopped or done meanwhile. */
    async begin(orgId: string, id: string): Promise<boolean> {
      const { rows } = await withOrg(systemOrgContext(orgId), (tx) =>
        tx.execute(sql`UPDATE macro_runs SET status = 'running' WHERE organization_id = ${orgId}
          AND id::text = ${id} AND status IN ('queued', 'running') RETURNING id`),
      );
      return rows.length > 0;
    },
    /** The next record that waits, or null when the run is over or has none left. */
    async next(orgId: string, run: MacroRun, after: number): Promise<MacroRunRecord | null> {
      const [row] = await withOrg(systemOrgContext(orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT x.position FROM macro_run_records x JOIN macro_runs r
              ON r.organization_id = x.organization_id AND r.id = x.run_id
            WHERE x.organization_id = ${orgId} AND x.run_id::text = ${run.id}
              AND r.status = 'running' AND x.state = 'waiting' AND x.position > ${after}
            ORDER BY x.position LIMIT 1`),
        ),
      );
      if (!row) return null;
      return (await this.records(orgId, run, Number(row.position) - 1, 1))[0] ?? null;
    },
    async settle(
      orgId: string,
      runId: string,
      position: number,
      results: Readonly<Record<number, MacroResult>>,
    ): Promise<void> {
      await withOrg(systemOrgContext(orgId), (tx) =>
        note(tx, orgId, { runId, position }, results, { settled: true }),
      );
    },
    /**
     * The e-mail of one record. `write` puts the message into the outbox and answers its id, in
     * the transaction that notes the result and counts the message against the day's limit of
     * mass e-mail. A second worker, or the same after a crash, finds the result and writes nothing.
     */
    async settleMail(
      orgId: string,
      runId: string,
      { position, index, address }: { position: number; index: number; address: string },
      write: () => Promise<string>,
    ): Promise<MacroResult | null> {
      const timeZone = await getOrganizationTimeZone(orgId);
      return withOrg(systemOrgContext(orgId), async (tx) => {
        if ((await lockRun(tx, orgId, runId))?.status !== "running") return null;
        const [row] = rowsOf(
          await tx.execute(sql`SELECT results FROM macro_run_records WHERE organization_id = ${orgId}
            AND run_id::text = ${runId} AND position = ${position} AND state = 'waiting'`),
        );
        if (!row) return null;
        const known = (row.results as Record<string, MacroResult>)[index];
        if (known) return known;
        const same = await wroteTo(
          tx,
          orgId,
          address,
          sql`SELECT outbox_id FROM macro_run_records WHERE organization_id = ${orgId}
            AND run_id::text = ${runId}`,
        );
        if (same) return { state: "refused", reason: "same_address" };
        if (!(await countMassMail(tx, orgId, now(), timeZone)))
          return { state: "refused", reason: "limit" };
        const result: MacroResult = { state: "done" };
        const outboxId = await write();
        await note(tx, orgId, { runId, position }, { [index]: result }, { outboxId });
        return result;
      });
    },
    async finish(orgId: string, id: string): Promise<void> {
      await withOrg(systemOrgContext(orgId), (tx) =>
        tx.execute(sql`UPDATE macro_runs r SET status = 'done', finished_at = now()
          WHERE organization_id = ${orgId} AND id::text = ${id} AND status = 'running'
            AND NOT EXISTS (SELECT 1 FROM macro_run_records x WHERE x.organization_id = ${orgId}
              AND x.run_id = r.id AND x.state = 'waiting')`),
      );
    },
    /** What was done stays; the other records are left alone. */
    async stop(orgId: string, id: string, reason: MacroStop, by?: string): Promise<void> {
      await withOrg(systemOrgContext(orgId), async (tx) => {
        const row = await lockRun(tx, orgId, id);
        if (!row || (by !== undefined && String(row.run_by) !== by)) {
          if (by !== undefined) throw new NotFoundError();
          return;
        }
        if (row.status !== "queued" && row.status !== "running") {
          if (by === undefined) return;
          throw new ConflictError(errorText("macroRunOver", "This run is already over."));
        }
        await tx.execute(sql`UPDATE macro_runs SET status = 'stopped', stop_reason = ${reason},
            finished_at = now() WHERE organization_id = ${orgId} AND id::text = ${id}`);
      });
    },
    /** Queues again what lost its job, and forgets the results of old runs. */
    async recover(orgId: string): Promise<void> {
      const rows = await withOrg(systemOrgContext(orgId), async (tx) => {
        await tx.execute(sql`DELETE FROM macro_runs WHERE organization_id = ${orgId}
          AND finished_at < now() - make_interval(days => ${MACRO_RUN_DAYS})`);
        return rowsOf(
          await tx.execute(sql`SELECT id FROM macro_runs WHERE organization_id = ${orgId}
            AND status IN ('queued', 'running') AND created_at < now() - interval '5 minutes'`),
        );
      });
      // One further job an hour for each; a second one at the same time finds everything marked.
      const hour = String(Math.floor(now().getTime() / 3_600_000));
      for (const { id } of rows) await enqueue(orgId, String(id), hour);
    },
  };
}
export type MacroStore = ReturnType<typeof createMacroStore>;

const notYours = () =>
  new ForbiddenError(
    errorText("macroOwner", "Only the person who created this macro can change it."),
    "permission_denied",
  );
