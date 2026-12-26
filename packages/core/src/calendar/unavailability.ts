import { sql } from "drizzle-orm";
import { errorText, NotFoundError, ValidationError } from "../errors";
import { type OrgContext, withOrg } from "../tenancy";

import { lockBookingCalendar } from "./booking-lock";

export const UNAVAILABILITY_COMMENTS_LIMIT = 2000;

export interface Unavailability {
  id: string;
  userId: string;
  userName: string;
  /** UTC ISO instants; the end is exclusive. */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  comments: string;
}

const instant = (value: unknown): string | null => {
  const at = typeof value === "string" ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
};

/** Checks a request body; the signed-in member is always the one who is unavailable. */
function parse(input: unknown): Omit<Unavailability, "id" | "userId" | "userName"> {
  const body = (input ?? {}) as Record<string, unknown>;
  const startsAt = instant(body.startsAt);
  const endsAt = instant(body.endsAt);
  if (!startsAt || !endsAt || endsAt <= startsAt)
    throw new ValidationError({
      endsAt: [errorText("unavailableRange", "The end must be after the start.")],
    });
  const comments = typeof body.comments === "string" ? body.comments.trim() : "";
  if (comments.length > UNAVAILABILITY_COMMENTS_LIMIT)
    throw new ValidationError({
      comments: [errorText("unavailableComments", "Comments can have at most 2000 characters.")],
    });
  return { startsAt, endsAt, allDay: body.allDay === true, comments };
}

const read = (row: Record<string, unknown>): Unavailability => ({
  id: String(row.id),
  userId: String(row.user_id),
  userName: String(row.user_name ?? ""),
  startsAt: new Date(row.starts_at as string | Date).toISOString(),
  endsAt: new Date(row.ends_at as string | Date).toISOString(),
  allDay: row.all_day === true,
  comments: String(row.comments),
});

export const unavailability = {
  /** Everyone's times that overlap `[from, to)`. */
  list: (ctx: OrgContext, from: unknown, to: unknown): Promise<Unavailability[]> => {
    const start = instant(from);
    const end = instant(to);
    if (!start || !end)
      throw new ValidationError({
        from: [errorText("unavailableRange", "The end must be after the start.")],
      });
    return withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT c.id, c.user_id, u.name AS user_name, c.starts_at, c.ends_at, c.all_day, c.comments
        FROM calendar_unavailability c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.organization_id = ${ctx.orgId}
          AND starts_at < ${end}::timestamptz AND ends_at > ${start}::timestamptz
        ORDER BY c.starts_at, c.id LIMIT 500`);
      return rows.map(read);
    });
  },
  add: (ctx: OrgContext, input: unknown): Promise<Unavailability> => {
    const { startsAt, endsAt, allDay, comments } = parse(input);
    return withOrg(ctx, async (tx) => {
      await lockBookingCalendar(tx, ctx.orgId);
      const { rows } = await tx.execute(sql`
        INSERT INTO calendar_unavailability
          (organization_id, user_id, starts_at, ends_at, all_day, comments)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${startsAt}, ${endsAt}, ${allDay}, ${comments})
        RETURNING id, user_id, starts_at, ends_at, all_day, comments`);
      return read(rows[0] as Record<string, unknown>);
    });
  },
  /** Members remove only their own; anything else reads as not found. */
  remove: (ctx: OrgContext, id: string): Promise<void> =>
    withOrg(ctx, async (tx) => {
      await lockBookingCalendar(tx, ctx.orgId);
      const { rows } = await tx.execute(sql`
        DELETE FROM calendar_unavailability
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
          AND id::text = ${id}
        RETURNING id`);
      if (!rows.length) throw new NotFoundError();
    }),
};
