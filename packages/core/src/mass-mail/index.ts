import { type SQL, sql } from "drizzle-orm";
import { isoOrNull, rowsOf } from "../approvals/shared";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { addDays, startOfZonedDay, zonedDay } from "../format";
import { type JobDefinition, type JobQueue, jobKey } from "../jobs";
import { holdMailSending } from "../mail/organization-delivery";
import { assertNotSandbox, getOrganizationTimeZone, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  MASS_MAIL_DAILY_LIMIT,
  MASS_MAIL_RECORDS,
  MASS_MAIL_SCHEDULED,
  type MassMail,
  type MassMailRecipient,
  type MassMailSkip,
  type MassMailStatus,
  type MassMailStop,
} from "./model";

export * from "./model";

/**
 * One e-mail template sent to many records (ADR 0051). This part holds what is stored: the mass
 * e-mail, whom it goes to, and how many messages the organization sent today. The application
 * writes the messages, one recipient per transaction, into the outbox every mail goes through.
 */
export const MASS_MAIL_JOB_KIND = "mass_mail";
export const massMailJobDefinitions: readonly JobDefinition[] = [
  // Safe to run again: each recipient is locked, written and marked in one transaction.
  {
    kind: MASS_MAIL_JOB_KIND,
    version: 1,
    referenceKeys: ["massMailId", "runGeneration"],
    retrySafe: true,
  },
];

/** A day of the limit is never much shorter than one; the clock change in spring takes an hour. */
const SHORTEST_DAY_MS = 23 * 3_600_000;
/**
 * When a day that starts to count now ends: at midnight in the zone of the organization. After a
 * change of the zone that can come soon after the end of the last day; then it is the next one.
 */
function endOfDay(now: Date, lastEnd: Date, timeZone: string): Date {
  const midnight = (days: number) =>
    startOfZonedDay(addDays(zonedDay(now, timeZone), days), timeZone);
  const next = midnight(1);
  return new Date(next - lastEnd.getTime() < SHORTEST_DAY_MS ? midnight(2) : next);
}

const YEAR_MS = 366 * 86_400_000;

/**
 * Takes one message from the limit of the day, in the transaction that writes it. False when none
 * is left. The row of the organization is locked by the first of several senders; the others wait.
 */
export async function countMassMail(
  tx: Transaction,
  orgId: string,
  at: Date,
  timeZone: string,
): Promise<boolean> {
  await tx.execute(sql`INSERT INTO mass_mail_days (organization_id, used, ends_at)
    VALUES (${orgId}, 0, to_timestamp(0)) ON CONFLICT (organization_id) DO NOTHING`);
  const [day] = rowsOf(
    await tx.execute(sql`SELECT used, ends_at FROM mass_mail_days
      WHERE organization_id = ${orgId} FOR UPDATE`),
  );
  const ends = new Date(day?.ends_at as string);
  const isOver = ends <= at;
  if (!isOver && Number(day?.used) >= MASS_MAIL_DAILY_LIMIT) return false;
  await tx.execute(sql`UPDATE mass_mail_days SET used = ${isOver ? 1 : Number(day?.used) + 1},
      ends_at = ${(isOver ? endOfDay(at, ends, timeZone) : ends).toISOString()}
    WHERE organization_id = ${orgId}`);
  return true;
}
/** Whether one of these messages of the outbox goes to the address. */
export async function wroteTo(
  tx: Transaction,
  orgId: string,
  address: string,
  outboxIds: SQL,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`SELECT 1 FROM mail_outbox o
    JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
    WHERE o.organization_id = ${orgId} AND o.id IN (${outboxIds})
      AND lower(m.to_list->0->>'address') = ${address.toLowerCase()} LIMIT 1`);
  return rows.length > 0;
}

/** What became of the message of a written recipient, read from the outbox. */
const outcome = sql`CASE WHEN r.state <> 'written' THEN r.state
  WHEN o.status = 'sent' THEN 'sent'
  WHEN o.status IN ('queued', 'sending') THEN 'queued' ELSE 'not_sent' END`;
const joined = sql`mass_mail_recipients r LEFT JOIN mail_outbox o
  ON o.organization_id = r.organization_id AND o.id = r.outbox_id`;

type Row = Record<string, unknown>;
const massMailOf = (row: Row): MassMail => {
  const counts = (row.counts ?? {}) as Record<string, number>;
  const of = (name: string) => counts[name] ?? 0;
  return {
    id: String(row.id),
    module: String(row.module),
    templateId: row.template_id === null ? null : String(row.template_id),
    templateName: String(row.template_name),
    listName: String(row.list_name),
    viewId: row.view_id === null ? null : String(row.view_id),
    mailboxId: String(row.mailbox_id),
    status: row.status as MassMailStatus,
    stopReason: row.stop_reason as MassMailStop | null,
    scheduledAt: isoOrNull(row.scheduled_at) ?? "",
    startedAt: isoOrNull(row.started_at),
    finishedAt: isoOrNull(row.finished_at),
    createdBy: String(row.created_by),
    createdAt: isoOrNull(row.created_at) ?? "",
    requestedAt: row.requested_at === null ? null : String(row.requested_at),
    generation: Number(row.generation),
    counts: {
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
      waiting: of("waiting"),
      sent: of("sent"),
      queued: of("queued"),
      notSent: of("not_sent"),
      skipped: of("skipped"),
    },
  };
};
const withCounts = sql`m.*, (SELECT jsonb_object_agg(c.outcome, c.count) FROM (
    SELECT ${outcome} AS outcome, count(*)::int AS count FROM ${joined}
    WHERE r.organization_id = m.organization_id AND r.mass_mail_id = m.id GROUP BY 1) c) AS counts`;

const gone = () => new NotFoundError();
const changed = () =>
  new ConflictError(
    errorText("massMailChanged", "This mass e-mail has changed. Refresh the page and try again."),
  );
/** Of the moment given: a time in the past means now. */
function timeOf(value: string | null, now: Date): Date {
  if (value === null) return now;
  const at = new Date(value);
  if (!(at > now) || at.getTime() > now.getTime() + YEAR_MS)
    throw new ValidationError({
      scheduledAt: [errorText("massMailTime", "Choose a time within the next year.")],
    });
  return at;
}

export interface CreateMassMail {
  module: string;
  templateId: string;
  templateName: string;
  mailboxId: string;
  /** Null: at once. */
  scheduledAt: string | null;
  audience: { ids: readonly string[] } | { viewId: string; name: string };
  /** When it was asked for; refused when the permission to send changed since. */
  askedAt?: string;
}

export function createMassMailStore(deps: { jobQueue: JobQueue; now?: () => Date }) {
  const now = () => deps.now?.() ?? new Date();
  /** `again` names a further job for the same start; a repeated one with the same name is one. */
  const enqueue = (orgId: string, id: string, generation: number, at: Date, again?: string) =>
    deps.jobQueue.enqueue(
      { organizationId: orgId },
      {
        kind: MASS_MAIL_JOB_KIND,
        payloadVersion: 1,
        payload: { massMailId: id, runGeneration: String(generation) },
        idempotencyKey: jobKey("mass_mail", id, generation, again ?? ""),
        runAt: at.getTime(),
      },
    );
  const lockOf = async (tx: Transaction, orgId: string, id: string): Promise<Row> => {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT * FROM mass_mails
        WHERE organization_id = ${orgId} AND id::text = ${id} FOR UPDATE`),
    );
    if (!row) throw gone();
    return row;
  };
  /** One scheduled mass e-mail more. The lock keeps two at once from both taking the last place. */
  const assertRoom = async (tx: Transaction, orgId: string, module: string) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mass_mail:${orgId}:${module}`}, 0))`,
    );
    const [row] = rowsOf(
      await tx.execute(sql`SELECT count(*)::int AS count FROM mass_mails
        WHERE organization_id = ${orgId} AND module = ${module} AND status = 'scheduled'`),
    );
    if (Number(row?.count) >= MASS_MAIL_SCHEDULED)
      throw new ValidationError({
        scheduledAt: [
          errorText(
            "massMailFull",
            "Ten mass e-mails are already scheduled for this module. Stop or delete one first.",
          ),
        ],
      });
  };
  const own = (ctx: OrgContext, row: Row) => {
    if (String(row.created_by) !== ctx.userId)
      throw new ForbiddenError(
        errorText("massMailOwner", "Only the person who created this mass e-mail can change it."),
        "permission_denied",
      );
  };

  async function get(ctx: Pick<OrgContext, "orgId">, id: string): Promise<MassMail> {
    const rows = await withOrg(systemOrgContext(ctx.orgId), async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT ${withCounts} FROM mass_mails m
          WHERE m.organization_id = ${ctx.orgId} AND m.id::text = ${id}`),
      ),
    );
    if (!rows[0]) throw gone();
    return massMailOf(rows[0]);
  }

  return {
    get,

    async list(ctx: OrgContext, module: string): Promise<MassMail[]> {
      const rows = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT ${withCounts} FROM (
              SELECT * FROM mass_mails WHERE organization_id = ${ctx.orgId} AND module = ${module}
              ORDER BY created_at DESC, id DESC LIMIT 200) m
            ORDER BY m.created_at DESC, m.id DESC`),
        ),
      );
      return rows.map(massMailOf);
    },

    /** The messages that may still be written today. */
    async left(ctx: Pick<OrgContext, "orgId">): Promise<number> {
      const [row] = await withOrg(systemOrgContext(ctx.orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT used FROM mass_mail_days
            WHERE organization_id = ${ctx.orgId} AND ends_at > ${now().toISOString()}`),
        ),
      );
      return Math.max(0, MASS_MAIL_DAILY_LIMIT - Number(row?.used ?? 0));
    },

    async create(ctx: OrgContext, input: CreateMassMail): Promise<string> {
      await assertNotSandbox(ctx.orgId);
      const at = timeOf(input.scheduledAt, now());
      const chosen = "ids" in input.audience ? [...new Set(input.audience.ids)] : null;
      if (chosen && !chosen.length)
        throw new ValidationError({ ids: [errorText("massMailNobody", "Choose a record first.")] });
      if (chosen && chosen.length > MASS_MAIL_RECORDS) throw tooMany();
      return withOrg(ctx, async (tx) => {
        const requestedAt = await holdMailSending(tx, ctx.orgId, input.askedAt);
        if (input.scheduledAt !== null) await assertRoom(tx, ctx.orgId, input.module);
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO mass_mails (organization_id, module, template_id,
              template_name, view_id, list_name, mailbox_id, status, scheduled_at, created_by,
              requested_at)
            VALUES (${ctx.orgId}, ${input.module}, ${input.templateId}, ${input.templateName},
              ${"viewId" in input.audience ? input.audience.viewId : null},
              ${"viewId" in input.audience ? input.audience.name : ""}, ${input.mailboxId},
              'scheduled', ${at.toISOString()}, ${ctx.userId}, ${requestedAt}::timestamptz)
            RETURNING id, generation`),
        );
        const id = String(row?.id);
        if (chosen) await addRecipients(tx, ctx.orgId, id, chosen);
        await enqueue(ctx.orgId, id, Number(row?.generation), at);
        return id;
      });
    },

    /** Only what has not started yet has a time to change. */
    async reschedule(
      ctx: OrgContext,
      id: string,
      scheduledAt: string,
      askedAt?: string,
    ): Promise<void> {
      await assertNotSandbox(ctx.orgId);
      const at = timeOf(scheduledAt, now());
      await withOrg(ctx, async (tx) => {
        const requestedAt = await holdMailSending(tx, ctx.orgId, askedAt);
        const row = await lockOf(tx, ctx.orgId, id);
        own(ctx, row);
        if (row.started_at !== null || !["scheduled", "stopped"].includes(String(row.status)))
          throw changed();
        if (row.status === "stopped") await assertRoom(tx, ctx.orgId, String(row.module));
        await run(tx, ctx.orgId, id, "scheduled", at, requestedAt);
      });
    },

    /** What was handed over stays sent; the others wait. */
    async stop(ctx: OrgContext, id: string): Promise<void> {
      await withOrg(ctx, async (tx) => {
        const row = await lockOf(tx, ctx.orgId, id);
        own(ctx, row);
        if (!["scheduled", "sending"].includes(String(row.status))) throw changed();
        await halt(tx, ctx.orgId, id, "person");
      });
    },

    /** Goes on where it stopped, or at its time when that is still ahead. */
    async start(ctx: OrgContext, id: string, askedAt?: string): Promise<void> {
      await assertNotSandbox(ctx.orgId);
      await withOrg(ctx, async (tx) => {
        const requestedAt = await holdMailSending(tx, ctx.orgId, askedAt);
        const row = await lockOf(tx, ctx.orgId, id);
        own(ctx, row);
        if (row.status !== "stopped") throw changed();
        const planned = new Date(row.scheduled_at as string);
        const at = planned > now() ? planned : now();
        if (planned > now()) await assertRoom(tx, ctx.orgId, String(row.module));
        const status = row.started_at === null ? "scheduled" : "sending";
        await run(tx, ctx.orgId, id, status, at, requestedAt);
      });
    },

    async remove(ctx: OrgContext, id: string, isAdmin: boolean): Promise<void> {
      await withOrg(ctx, async (tx) => {
        const row = await lockOf(tx, ctx.orgId, id);
        if (!isAdmin) own(ctx, row);
        if (row.status === "sending")
          throw new ConflictError(
            errorText("massMailSending", "Stop this mass e-mail before you delete it."),
          );
        await tx.execute(
          sql`DELETE FROM mass_mails WHERE organization_id = ${ctx.orgId} AND id::text = ${id}`,
        );
      });
    },

    async recipients(
      ctx: OrgContext,
      id: string,
      page: { after: number; limit: number },
    ): Promise<MassMailRecipient[]> {
      const rows = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT r.position, r.record_id, ${outcome} AS outcome,
              CASE WHEN r.state = 'written' THEN o.last_error ELSE r.reason END AS reason
            FROM ${joined} WHERE r.organization_id = ${ctx.orgId} AND r.mass_mail_id::text = ${id}
              AND r.position > ${page.after} ORDER BY r.position LIMIT ${page.limit}`),
        ),
      );
      return rows.map((row) => ({
        position: Number(row.position),
        recordId: row.record_id === null ? null : String(row.record_id),
        state: row.outcome as MassMailRecipient["state"],
        reason: row.reason === null ? null : String(row.reason),
      }));
    },

    /** Settles whom it goes to. False when it was stopped or started again meanwhile. */
    async begin(mail: MassMail, orgId: string, ids: readonly string[] | null): Promise<boolean> {
      return withOrg(systemOrgContext(orgId), async (tx) => {
        const row = await lockOf(tx, orgId, mail.id);
        if (row.status !== "scheduled" || Number(row.generation) !== mail.generation) return false;
        if (ids) await addRecipients(tx, orgId, mail.id, ids);
        await tx.execute(sql`UPDATE mass_mails SET status = 'sending', started_at = now()
          WHERE organization_id = ${orgId} AND id::text = ${mail.id}`);
        return true;
      });
    },

    async waiting(mail: MassMail, orgId: string, limit: number) {
      return withOrg(systemOrgContext(orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT position, record_id FROM mass_mail_recipients
            WHERE organization_id = ${orgId} AND mass_mail_id::text = ${mail.id}
              AND state = 'waiting' ORDER BY position LIMIT ${limit}`),
        ).map((row) => ({
          position: Number(row.position),
          recordId: row.record_id === null ? null : String(row.record_id),
        })),
      );
    },

    /**
     * Settles one recipient; an address this mass e-mail wrote to already is left out. `write` puts the message into the outbox and answers its id; it runs
     * in the same transaction as the mark and the day's count, so a crash leaves either all of
     * them or none, and a second worker finds the recipient settled. `over`: this mass e-mail has
     * nothing more to do for the caller.
     */
    async settle(
      mail: MassMail,
      orgId: string,
      position: number,
      what: { skip: MassMailSkip } | { address: string; write: () => Promise<string> },
    ): Promise<"done" | "over" | "limit"> {
      const timeZone = await getOrganizationTimeZone(orgId);
      return withOrg(systemOrgContext(orgId), async (tx) => {
        // Before the row, as whoever changes the permission does it.
        if ("write" in what) await holdMailSending(tx, orgId, mail.requestedAt);
        const [row] = rowsOf(
          await tx.execute(sql`SELECT status, generation FROM mass_mails
            WHERE organization_id = ${orgId} AND id::text = ${mail.id} FOR UPDATE`),
        );
        if (row?.status !== "sending" || Number(row.generation) !== mail.generation) return "over";
        const [waits] = rowsOf(
          await tx.execute(sql`SELECT 1 FROM mass_mail_recipients
            WHERE organization_id = ${orgId} AND mass_mail_id::text = ${mail.id}
              AND position = ${position} AND state = 'waiting'`),
        );
        if (!waits) return "done";
        const mark = (state: string, reason: string | null, outboxId: string | null) =>
          tx.execute(sql`UPDATE mass_mail_recipients
            SET state = ${state}, reason = ${reason}, outbox_id = ${outboxId}
            WHERE organization_id = ${orgId} AND mass_mail_id::text = ${mail.id}
              AND position = ${position}`);
        if ("skip" in what) {
          await mark("skipped", what.skip, null);
          return "done";
        }
        const same = await wroteTo(
          tx,
          orgId,
          what.address,
          sql`SELECT outbox_id FROM mass_mail_recipients WHERE organization_id = ${orgId}
            AND mass_mail_id::text = ${mail.id} AND state = 'written'`,
        );
        if (same) {
          await mark("skipped", "same_address", null);
          return "done";
        }
        if (!(await countMassMail(tx, orgId, now(), timeZone))) {
          await tx.execute(sql`UPDATE mass_mail_recipients SET state = 'skipped', reason = 'limit'
            WHERE organization_id = ${orgId} AND mass_mail_id::text = ${mail.id}
              AND state = 'waiting'`);
          return "limit";
        }
        await mark("written", null, await what.write());
        return "done";
      });
    },

    async finish(mail: MassMail, orgId: string): Promise<void> {
      await withOrg(systemOrgContext(orgId), (tx) =>
        tx.execute(sql`UPDATE mass_mails SET status = 'sent', finished_at = now()
          WHERE organization_id = ${orgId} AND id::text = ${mail.id} AND status = 'sending'
            AND generation = ${mail.generation}`),
      );
    },

    /** Stops by itself; the creator reads why and can start it again. */
    async fail(orgId: string, id: string, generation: number, reason: MassMailStop) {
      await withOrg(systemOrgContext(orgId), async (tx) => {
        const [row] = rowsOf(
          await tx.execute(sql`SELECT status, generation FROM mass_mails
            WHERE organization_id = ${orgId} AND id::text = ${id} FOR UPDATE`),
        );
        if (Number(row?.generation) === generation && row?.status !== "sent")
          if (row?.status !== "stopped") await halt(tx, orgId, id, reason);
      });
    },

    /** Queues again what is due and lost its job; a second job for the same finds nothing to do. */
    async recover(orgId: string): Promise<void> {
      const rows = await withOrg(systemOrgContext(orgId), async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT id, generation FROM mass_mails
            WHERE organization_id = ${orgId} AND status IN ('scheduled', 'sending')
              AND scheduled_at < now() - interval '5 minutes'`),
        ),
      );
      const hour = String(Math.floor(now().getTime() / 3_600_000));
      for (const row of rows)
        await enqueue(orgId, String(row.id), Number(row.generation), now(), hour);
    },
  };

  async function run(
    tx: Transaction,
    orgId: string,
    id: string,
    status: string,
    at: Date,
    requestedAt: string,
  ) {
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE mass_mails SET status = ${status}, stop_reason = NULL,
          scheduled_at = ${at.toISOString()}, requested_at = ${requestedAt}::timestamptz,
          generation = generation + 1
        WHERE organization_id = ${orgId} AND id::text = ${id} RETURNING generation`),
    );
    await enqueue(orgId, id, Number(row?.generation), at);
  }
}
export type MassMailStore = ReturnType<typeof createMassMailStore>;

export const tooMany = () =>
  new ValidationError({
    ids: [
      errorText(
        "massMailTooMany",
        `A mass e-mail goes to at most ${MASS_MAIL_RECORDS} records. Narrow the list down.`,
        { max: MASS_MAIL_RECORDS },
      ),
    ],
  });

const halt = (tx: Transaction, orgId: string, id: string, reason: MassMailStop) =>
  tx.execute(sql`UPDATE mass_mails SET status = 'stopped', stop_reason = ${reason},
      generation = generation + 1
    WHERE organization_id = ${orgId} AND id::text = ${id}`);

/** Every mass e-mail that is planned or on its way; each goes on only when its creator starts it. */
export const stopMassMails = (tx: Transaction, orgId: string, reason: MassMailStop) =>
  tx.execute(sql`UPDATE mass_mails SET status = 'stopped', stop_reason = ${reason},
      generation = generation + 1
    WHERE organization_id = ${orgId} AND status IN ('scheduled', 'sending')`);

const addRecipients = (tx: Transaction, orgId: string, id: string, records: readonly string[]) =>
  tx.execute(sql`INSERT INTO mass_mail_recipients
      (organization_id, mass_mail_id, position, record_id, state)
    SELECT ${orgId}, ${id}, x.position, x.id, 'waiting'
    FROM jsonb_array_elements_text(${JSON.stringify(records)}::jsonb) WITH ORDINALITY AS x(id, position)`);
