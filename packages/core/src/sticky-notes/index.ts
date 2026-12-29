import { type SQL, sql } from "drizzle-orm";
import { iso, isoOrNull, isUuid, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import {
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
} from "../jobs";
import type { MailSendingRefusal } from "../mail/recipient-policy";
import { NotificationService } from "../notifications";
import { type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import {
  newStickyNoteSchema,
  STICKY_NOTE_LIMITS,
  type StickyNote,
  type StickyNoteColor,
  sanitizeStickyNote,
  stickyNoteChangeSchema,
  stickyNoteText,
} from "./model";

export * from "./model";

export const STICKY_NOTE_JOB_KIND = "sticky_note_reminder";
export const stickyNoteJobDefinitions: readonly JobDefinition[] = [
  {
    kind: STICKY_NOTE_JOB_KIND,
    version: 1,
    // `dueRef` is the time in epoch seconds: a changed reminder makes the old job void.
    referenceKeys: ["noteId", "dueRef"],
    retrySafe: true,
  },
];

export interface StickyNoteDeps {
  jobQueue: JobQueue;
  /** Hands the reminder to the owner's own mail. */
  sendMail: (
    ctx: OrgContext,
    /** `requestedAt`: when the reminder was due. */
    mail: { text: string; idempotencyKey: string; requestedAt: string },
  ) => Promise<"queued" | "not_sent" | "not_allowed" | MailSendingRefusal>;
  now?: () => Date;
}

const project = (row: Row): StickyNote => ({
  id: String(row.id),
  body: String(row.body),
  text: String(row.plain),
  color: row.color as StickyNoteColor,
  x: Number(row.x),
  y: Number(row.y),
  width: Number(row.width),
  height: Number(row.height),
  minimized: row.minimized === true,
  z: Number(row.z),
  remindAt: isoOrNull(row.remind_at),
  remindedAt: isoOrNull(row.reminded_at),
  reminderSeen: row.reminder_seen === true,
  revision: Number(row.revision),
  updatedAt: iso(row.updated_at),
});
const seconds = (at: Date) => String(Math.floor(at.getTime() / 1000));
const missing = () =>
  new NotFoundError(errorText("stickyNoteGone", "This note does not exist any more."));
const notifications = new NotificationService();

/** Notes a person puts over the pages. Nobody else reads them, administrators included. */
export class StickyNotes {
  constructor(private readonly deps: StickyNoteDeps) {}

  private now() {
    return this.deps.now?.() ?? new Date();
  }
  private mine(ctx: OrgContext, id: string): SQL {
    if (!isUuid(id)) throw missing();
    return sql`organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND id = ${id}`;
  }

  /** Oldest first, which is the order they were made in. */
  list(ctx: OrgContext): Promise<StickyNote[]> {
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM sticky_notes
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} ORDER BY id`),
      ).map(project),
    );
  }

  create(ctx: OrgContext, raw: unknown): Promise<StickyNote> {
    const input = parseInput(newStickyNoteSchema, raw);
    return withOrg(ctx, async (tx) => {
      // Two windows at once must not pass the limit together.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sticky_notes:${ctx.orgId}:${ctx.userId}`}, 0))`,
      );
      const [count] = rowsOf(
        await tx.execute(sql`SELECT count(*) AS notes, coalesce(max(z), 0) AS top FROM sticky_notes
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
      );
      if (Number(count?.notes) >= STICKY_NOTE_LIMITS.notes)
        throw new ConflictError(
          errorText("stickyNoteLimit", `You can have at most ${STICKY_NOTE_LIMITS.notes} notes.`, {
            max: STICKY_NOTE_LIMITS.notes,
          }),
        );
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO sticky_notes
            (organization_id, user_id, color, x, y, width, height, z)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${input.color}, ${input.x}, ${input.y},
            ${input.width}, ${input.height}, ${Number(count?.top) + 1}) RETURNING *`),
      );
      return project(row as Row);
    });
  }

  change(ctx: OrgContext, id: string, raw: unknown): Promise<StickyNote> {
    const input = parseInput(stickyNoteChangeSchema, raw);
    return withOrg(ctx, async (tx) => {
      const mine = this.mine(ctx, id);
      const [current] = rowsOf(
        await tx.execute(sql`SELECT * FROM sticky_notes WHERE ${mine} FOR UPDATE`),
      );
      if (!current) throw missing();
      const sets: SQL[] = [sql`updated_at = now()`];
      for (const name of ["color", "x", "y", "width", "height", "minimized"] as const)
        if (input[name] !== undefined) sets.push(sql`${sql.identifier(name)} = ${input[name]}`);
      if (input.body !== undefined) {
        if (Number(current.revision) !== input.revision)
          throw new ConflictError(
            errorText("stickyNoteChanged", "This note was changed in another window."),
          );
        const body = sanitizeStickyNote(input.body);
        const text = stickyNoteText(body);
        // Written out properly, the markup can be longer than it came.
        if (text.length > STICKY_NOTE_LIMITS.text || body.length > STICKY_NOTE_LIMITS.html)
          throw new ValidationError({
            body: [
              errorText(
                "stickyNoteLong",
                `A note can have at most ${STICKY_NOTE_LIMITS.text} characters.`,
                { max: STICKY_NOTE_LIMITS.text },
              ),
            ],
          });
        sets.push(sql`body = ${body}`, sql`plain = ${text}`, sql`revision = revision + 1`);
      }
      if (input.front)
        sets.push(sql`z = (SELECT max(z) + 1 FROM sticky_notes
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId})`);
      if (input.reminderSeen) sets.push(sql`reminder_seen = true`);
      if (input.remindAt !== undefined) {
        const due = input.remindAt === null ? null : new Date(input.remindAt);
        if (due && due <= this.now())
          throw new ValidationError({
            remindAt: [errorText("stickyNotePast", "Choose a time in the future.")],
          });
        sets.push(
          sql`remind_at = ${due?.toISOString() ?? null}`,
          sql`reminded_at = NULL`,
          sql`reminder_seen = true`,
        );
        if (due) await this.schedule(ctx.orgId, id, due);
      }
      const [row] = rowsOf(
        await tx.execute(
          sql`UPDATE sticky_notes SET ${sql.join(sets, sql`, `)} WHERE ${mine} RETURNING *`,
        ),
      );
      return project(row as Row);
    });
  }

  async remove(ctx: OrgContext, id: string): Promise<void> {
    const mine = this.mine(ctx, id);
    await withOrg(ctx, (tx) => tx.execute(sql`DELETE FROM sticky_notes WHERE ${mine}`));
  }

  private async schedule(orgId: string, noteId: string, due: Date) {
    // A time that was taken back and set again needs a job of its own.
    await this.deps.jobQueue.enqueue(
      { organizationId: orgId },
      {
        kind: STICKY_NOTE_JOB_KIND,
        payloadVersion: 1,
        payload: { noteId, dueRef: seconds(due) },
        idempotencyKey: jobKey("sticky", noteId, seconds(due), this.now().getTime()),
        runAt: due.getTime(),
      },
    );
  }

  /** Gives one reminder; false when the note or its time is not the one of the job any more. */
  async remind(orgId: string, noteId: string, dueRef: string): Promise<boolean> {
    return withOrg(systemOrgContext(orgId), async (tx) => {
      const [row] = isUuid(noteId)
        ? rowsOf(
            await tx.execute(sql`UPDATE sticky_notes
              SET reminded_at = ${this.now().toISOString()}, reminder_seen = false
              WHERE organization_id = ${orgId} AND id = ${noteId} AND reminded_at IS NULL
                AND floor(extract(epoch FROM remind_at)) = ${Number(dueRef)}
              RETURNING *`),
          )
        : [];
      if (!row) return false;
      const owner = String(row.user_id);
      const mail = await this.deps.sendMail(
        { ...systemOrgContext(orgId), userId: owner },
        {
          text: String(row.plain),
          idempotencyKey: jobKey("sticky", noteId, dueRef),
          requestedAt: new Date(row.remind_at as string).toISOString(),
        },
      );
      await notifications.notify(tx, orgId, {
        recipients: [owner],
        kind: "sticky_note",
        actorUserId: null,
        // Never the words: they would outlive the note.
        subject: {
          noteId,
          ...(mail === "queued" ? {} : { emailNotSent: true }),
          ...(mail === "queued" || mail === "not_sent" ? {} : { emailReason: mail }),
        },
      });
      return true;
    });
  }

  handler(): JobHandler {
    return {
      kind: STICKY_NOTE_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: async (context) => {
        await context.checkpoint();
        const { noteId, dueRef } = context.job.payload;
        if (!noteId || !dueRef) return;
        try {
          await this.remind(context.organizationId, noteId, dueRef);
        } catch (error) {
          throw new JobExecutionError({ code: "transient", retryable: true }, error);
        }
      },
    };
  }
}
