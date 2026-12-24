import type { ImipRequest } from "../../core/src/calendar/imip-request";
import type {
  IncomingInvitationStore,
  InvitationStateStore,
  ProcessedMessageStore,
} from "../../core/src/calendar/invitation-store";
import type { InvitationState } from "../../core/src/calendar/rsvp";
import type { TenantDatabase } from "./definitions";

/**
 * Calendar preferences of one user; times are `HH:mm`, days Sunday 0 … Saturday 6. The four values
 * of the working week are there together or not at all.
 */
export interface StoredCalendarPreferences {
  weekStartsOn?: number;
  workDays?: number[];
  workStart?: string;
  workEnd?: string;
  /** What the calendar shows when it is opened without a choice: the view chosen last. */
  defaultView: "day" | "week" | "month";
  /** The activities that are drawn; all of them until the person chooses. */
  kinds?: string[];
}

export interface CalendarPreferenceRepository {
  get(organizationId: string, userId: string): Promise<StoredCalendarPreferences | null>;
  put(organizationId: string, userId: string, value: StoredCalendarPreferences): Promise<void>;
}

/** JSONB keeps a reply stamp as ISO text: the state hands it back as the `Date` it was. */
function reviveState(state: InvitationState): InvitationState {
  return {
    ...state,
    attendees: state.attendees.map((attendee) => ({
      ...attendee,
      lastReplyStamp:
        attendee.lastReplyStamp === null
          ? null
          : new Date(attendee.lastReplyStamp as unknown as string),
    })),
  };
}

/**
 * Durable invitation stores. Each statement is one transaction of the organization and carries
 * the organization besides row-level security. A request never replaces a newer SEQUENCE, and
 * marking a message is a single insert, so two writers cannot both see it as new.
 */
export function createPostgresInvitationStores(db: TenantDatabase): {
  states: InvitationStateStore;
  incoming: IncomingInvitationStore;
  processed: ProcessedMessageStore;
} {
  const org = (organizationId: string) => ({ orgId: organizationId });
  return {
    states: {
      async get(organizationId, uid) {
        const row = (
          await db.withOrg(org(organizationId), (tx) =>
            tx.query(
              "select state from calendar_invitation_states where organization_id=$1 and uid=$2",
              [organizationId, uid],
            ),
          )
        ).rows[0];
        return row ? reviveState(row.state as InvitationState) : null;
      },
      async put(organizationId, state) {
        await db.withOrg(org(organizationId), (tx) =>
          tx.query(
            `insert into calendar_invitation_states (organization_id, uid, state) values ($1,$2,$3)
             on conflict (organization_id, uid)
             do update set state=excluded.state, updated_at=now()`,
            [organizationId, state.uid, JSON.stringify(state)],
          ),
        );
      },
    },
    incoming: {
      async put(organizationId, request) {
        await db.withOrg(org(organizationId), (tx) =>
          tx.query(
            `insert into calendar_incoming_invitations (organization_id, uid, sequence, request)
             values ($1,$2,$3,$4)
             on conflict (organization_id, uid) do update
               set sequence=excluded.sequence, request=excluded.request, updated_at=now()
               where calendar_incoming_invitations.sequence <= excluded.sequence`,
            [organizationId, request.uid, request.sequence, JSON.stringify(request)],
          ),
        );
      },
      async get(organizationId, uid) {
        const row = (
          await db.withOrg(org(organizationId), (tx) =>
            tx.query(
              "select request from calendar_incoming_invitations where organization_id=$1 and uid=$2",
              [organizationId, uid],
            ),
          )
        ).rows[0];
        return row ? (row.request as ImipRequest) : null;
      },
      async list(organizationId) {
        return (
          await db.withOrg(org(organizationId), (tx) =>
            tx.query(
              "select request from calendar_incoming_invitations where organization_id=$1 order by uid",
              [organizationId],
            ),
          )
        ).rows.map((row) => row.request as ImipRequest);
      },
    },
    processed: {
      async markIfNew(organizationId, messageId) {
        const result = await db.withOrg(org(organizationId), (tx) =>
          tx.query(
            `insert into calendar_processed_messages (organization_id, message_id) values ($1,$2)
             on conflict do nothing`,
            [organizationId, messageId],
          ),
        );
        return result.rowCount === 1;
      },
    },
  };
}

export function createPostgresCalendarPreferenceRepository(
  db: TenantDatabase,
): CalendarPreferenceRepository {
  return {
    async get(organizationId, userId) {
      const row = (
        await db.withOrg({ orgId: organizationId }, (tx) =>
          tx.query(
            `select week_starts_on, work_days, work_start, work_end, default_view, kinds from calendar_preferences
             where organization_id=$1 and user_id=$2`,
            [organizationId, userId],
          ),
        )
      ).rows[0];
      return row
        ? {
            ...(row.work_days
              ? {
                  weekStartsOn: Number(row.week_starts_on),
                  workDays: (row.work_days as number[]).map(Number),
                  workStart: String(row.work_start),
                  workEnd: String(row.work_end),
                }
              : {}),
            defaultView: row.default_view as StoredCalendarPreferences["defaultView"],
            ...(row.kinds ? { kinds: row.kinds as string[] } : {}),
          }
        : null;
    },
    async put(organizationId, userId, value) {
      await db.withOrg({ orgId: organizationId }, (tx) =>
        tx.query(
          `insert into calendar_preferences
             (organization_id, user_id, week_starts_on, work_days, work_start, work_end, default_view, kinds)
           values ($1,$2,$3,$4,$5,$6,$7,$8)
           on conflict (organization_id, user_id) do update set
             week_starts_on=excluded.week_starts_on, work_days=excluded.work_days,
             work_start=excluded.work_start, work_end=excluded.work_end,
             default_view=excluded.default_view, kinds=excluded.kinds, updated_at=now()`,
          [
            organizationId,
            userId,
            value.weekStartsOn ?? null,
            value.workDays ? [...new Set(value.workDays)].sort() : null,
            value.workStart ?? null,
            value.workEnd ?? null,
            value.defaultView,
            value.kinds ?? null,
          ],
        ),
      );
    },
  };
}
