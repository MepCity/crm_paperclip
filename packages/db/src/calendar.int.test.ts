import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ImipInviteRequest } from "../../core/src/calendar/imip-request";
import {
  createInvitationProcessor,
  processMessageCalendarParts,
} from "../../core/src/calendar/invitation-store";
import type { InvitationState } from "../../core/src/calendar/rsvp";
import {
  createPostgresCalendarPreferenceRepository,
  createPostgresInvitationStores,
} from "./calendar";
import { createTenantDatabase } from "./tenancy";

let admin: pg.Client;
let url: URL;
const pools: pg.Pool[] = [];
/** A fresh pool and tenant database: what a restarted process starts with. */
async function connect() {
  const pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  pools.push(pool);
  return createTenantDatabase(pool, []);
}

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
});
afterAll(async () => {
  for (const pool of pools) await pool.end();
  await admin?.end();
});
beforeEach(async () => {
  await admin.query(
    "truncate calendar_invitation_states, calendar_incoming_invitations, calendar_processed_messages, calendar_preferences",
  );
});

const org = randomUUID();
const other = randomUUID();
const request = (sequence: number, summary: string): ImipInviteRequest => ({
  method: "REQUEST",
  uid: "uid-1@example.test",
  sequence,
  summary,
  start: "2026-12-24T09:00:00Z",
  end: "2026-12-24T10:00:00Z",
  organizer: { email: "organizer@example.test" },
  attendees: [{ email: "guest@example.test", partstat: "NEEDS-ACTION" }],
});
const state: InvitationState = {
  tenantId: org,
  uid: "meeting-1@example.test",
  sequence: 0,
  attendees: [
    { email: "guest@example.test", partstat: "NEEDS-ACTION", lastReplyStamp: null },
    {
      email: "other@example.test",
      partstat: "ACCEPTED",
      lastReplyStamp: new Date("2026-12-20T08:00:00.000Z"),
    },
  ],
};

describe("Postgres calendar invitation stores", () => {
  it("keeps state, the newest request and processed messages across a new connection", async () => {
    const first = createPostgresInvitationStores(await connect());
    await first.states.put(org, state);
    await first.incoming.put(org, request(2, "Second"));
    await first.incoming.put(org, request(1, "Older, arrives late"));
    expect(await first.processed.markIfNew(org, "message-1")).toBe(true);
    expect(await first.processed.markIfNew(org, "message-1")).toBe(false);

    const restarted = createPostgresInvitationStores(await connect());
    expect(await restarted.states.get(org, state.uid)).toEqual(state);
    expect((await restarted.incoming.get(org, "uid-1@example.test"))?.summary).toBe("Second");
    await restarted.incoming.put(org, request(3, "Third"));
    expect((await restarted.incoming.list(org)).map((item) => item.summary)).toEqual(["Third"]);
    expect(await restarted.processed.markIfNew(org, "message-1")).toBe(false);
  });

  it("keeps organizations apart", async () => {
    const stores = createPostgresInvitationStores(await connect());
    await stores.states.put(org, state);
    await stores.incoming.put(org, request(1, "Mine"));
    await stores.processed.markIfNew(org, "message-1");
    expect(await stores.states.get(other, state.uid)).toBeNull();
    expect(await stores.incoming.list(other)).toEqual([]);
    expect(await stores.processed.markIfNew(other, "message-1")).toBe(true);
  });

  it("lets concurrent writers mark a message as new only once", async () => {
    const [a, b] = [
      createPostgresInvitationStores(await connect()),
      createPostgresInvitationStores(await connect()),
    ];
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        (index % 2 ? a : b).processed.markIfNew(org, "message-race"),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("drives the invitation processor without applying a re-synced message twice", async () => {
    const processor = createInvitationProcessor(createPostgresInvitationStores(await connect()));
    const ics = [
      "BEGIN:VCALENDAR",
      "METHOD:REQUEST",
      "BEGIN:VEVENT",
      "UID:uid-2@example.test",
      "SEQUENCE:0",
      "DTSTART:20261224T090000Z",
      "DTEND:20261224T100000Z",
      "SUMMARY:Planning",
      "ORGANIZER:mailto:organizer@example.test",
      "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:guest@example.test",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    await processMessageCalendarParts(processor, org, "message-2", [ics]);
    const again = createInvitationProcessor(createPostgresInvitationStores(await connect()));
    await processMessageCalendarParts(again, org, "message-2", [ics]);
    expect(again.stats.duplicates).toBe(1);
    expect((await again.incoming.get(org, "uid-2@example.test"))?.summary).toBe("Planning");
  });
});

describe("Postgres calendar preferences", () => {
  it("stores one row per user and refuses impossible hours", async () => {
    const repository = createPostgresCalendarPreferenceRepository(await connect());
    expect(await repository.get(org, "user-a")).toBeNull();
    await repository.put(org, "user-a", {
      weekStartsOn: 0,
      workDays: [5, 1, 1, 2],
      workStart: "08:30",
      workEnd: "17:00",
      defaultView: "week",
    });
    await repository.put(org, "user-b", {
      weekStartsOn: 6,
      workDays: [6],
      workStart: "10:00",
      workEnd: "24:00",
      defaultView: "week",
    });
    const restarted = createPostgresCalendarPreferenceRepository(await connect());
    expect(await restarted.get(org, "user-a")).toEqual({
      weekStartsOn: 0,
      workDays: [1, 2, 5],
      workStart: "08:30",
      workEnd: "17:00",
      defaultView: "week",
    });
    // A person who only switched the view keeps following the hours of the organization.
    await repository.put(org, "user-c", { defaultView: "month", kinds: ["call", "task"] });
    expect(await restarted.get(org, "user-c")).toEqual({
      defaultView: "month",
      kinds: ["call", "task"],
    });
    expect((await restarted.get(org, "user-b"))?.weekStartsOn).toBe(6);
    expect(await restarted.get(other, "user-a")).toBeNull();
    await expect(
      restarted.put(org, "user-a", {
        weekStartsOn: 1,
        workDays: [1],
        workStart: "18:00",
        workEnd: "09:00",
        defaultView: "week",
      }),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      restarted.put(org, "user-a", {
        weekStartsOn: 7,
        workDays: [1],
        workStart: "09:00",
        workEnd: "18:00",
        defaultView: "week",
      }),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
