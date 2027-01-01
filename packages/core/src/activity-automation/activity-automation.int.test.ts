import { AsyncLocalStorage } from "node:async_hooks";
import { closeDb, createDb, type Database, schema } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cloneProfile,
  getAccessSnapshot,
  listProfiles,
  putModuleDefaults,
  updateProfile,
} from "../access";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { RecordLockedError } from "../errors";
import { recordGate } from "../functions/records";
import { fence, InMemoryJobQueue, JobCatalog, type JobHandler, PostgresJobQueue } from "../jobs";
import { runDueJobs } from "../jobs/testing";
import { createMailJobCatalog } from "../mail/outbox";
import { createInMemoryMailRepository } from "../mail/repository";
import { NotificationService } from "../notifications";
import { type FieldValue, type RecordInput, type RecordService, TODAY_DEFAULT } from "../records";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import type { RecordWriteObserver } from "../records/write-observer";
import {
  listMemberIds,
  type OrgContext,
  setOrganizationTimeZone,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  setTestMailSending,
} from "../testing";
import {
  type ActivityAutomationDeps,
  activityJobDefinitions,
  activityWriteObserver,
  applyToUpcoming,
  createReminderHandler,
  createSeriesHandler,
  deleteFromHere,
  deliverReminder,
  outboxReminderMail,
  reconcileActivities,
  seriesInfo,
  taskReminderMail,
} from "./index";

// Merges of every module are still stored from before only some of them could be merged.
vi.mock("../records/merge-modules", () => ({ canMergeRecords: () => true }));

const catalog = new JobCatalog(activityJobDefinitions);
const MINUTE = 60_000;
const DAY = 86_400_000;

describe("activity automation", () => {
  let ctx: OrgContext;
  let now: Date;
  let deps: ActivityAutomationDeps;
  let handlers: JobHandler[];
  let records: RecordService;

  const recordsWith = (options: object = {}) =>
    createFixtureRecordService(ctx, {
      system: true,
      now: () => now,
      listMemberIds: () => listMemberIds(ctx.orgId),
      ...options,
    });
  const run = () =>
    runDueJobs({
      queue: deps.jobQueue as PostgresJobQueue,
      catalog,
      handlers,
      organizationId: ctx.orgId,
    });
  const at = (iso: string) => {
    now = new Date(iso);
  };
  const inbox = async (userId = ctx.userId) =>
    (await new NotificationService().list({ ...ctx, userId })).items;
  const task = (fields: Record<string, FieldValue> = {}) =>
    records.create("Tasks", {
      Subject: "Write offer",
      Status: "Not Started",
      Owner: ctx.userId,
      Due_Date: "2026-12-10",
      ...fields,
    });
  const titled = async (module: "Tasks" | "Events", title: string) => {
    const field = module === "Tasks" ? "Subject" : "Event_Title";
    const viewId = module === "Tasks" ? "all-tasks" : "all-meetings";
    const found = [];
    for (let page = 1; ; page++) {
      const listed = await recordsWith().list(module, { viewId, page, perPage: 100 });
      found.push(...listed.records.filter((record) => record.fields[field] === title));
      if (!listed.moreRecords) break;
    }
    const date = module === "Tasks" ? "Due_Date" : "Start_DateTime";
    return found.sort((a, b) => String(a.fields[date]).localeCompare(String(b.fields[date])));
  };
  const days = async (title = "Write offer") =>
    (await titled("Tasks", title)).map((record) => record.fields.Due_Date);

  afterEach(() => {
    vi.unstubAllEnvs();
  });
  /** From here on the records of this test are stored in Postgres, as in the application. */
  let database: Database | undefined;
  const storeRecords = async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    database = createDb(url.toString());
    const repository = createRecordStoreRepository(
      await createTenantDatabase(database.$client, []),
    );
    installRecordPersistence(
      createRecordPersistence({
        repository: async () => repository,
        demoRecords: false,
        firstUser: async (who) => who.userId,
        writeObserver: (actor) => activityWriteObserver(actor, deps),
      }),
    );
    records = recordsWith({ writeObserver: activityWriteObserver(ctx, deps) });
  };
  afterEach(async () => {
    if (!database) return;
    installRecordPersistence(undefined);
    forgetRecordStoresForTests();
    await closeDb(database);
    database = undefined;
  });

  beforeEach(async () => {
    // Nobody is written to outside production unless a fake stands in for the mail service.
    vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
    ({ ctx } = await createTestOrganization());
    await setTestMailSending(ctx);
    at("2026-12-01T08:00:00.000Z");
    deps = {
      jobQueue: new PostgresJobQueue(
        catalog,
        () => now.getTime(),
        () => 1,
      ),
      now: () => now,
      recordServiceFor: (system) =>
        createFixtureRecordService(system, {
          system: true,
          actorName: "Recurring activity",
          source: "recurrence",
          now: () => now,
          listMemberIds: () => listMemberIds(system.orgId),
        }),
    };
    handlers = [createReminderHandler(deps), createSeriesHandler(deps)];
    records = recordsWith({ writeObserver: activityWriteObserver(ctx, deps) });
  });

  it("dates what it writes by the organization's own day, far from Istanbul", async () => {
    await setOrganizationTimeZone(ctx, { timeZone: "America/Los_Angeles" });
    await addTestFields(ctx, "Tasks", [
      ...[{ ...fieldBase, apiName: "Made_On", label: "Made", dataType: "date" as const }].map(
        (field) => ({ ...field, defaultValue: TODAY_DEFAULT }),
      ),
    ]);
    // The evening of 1 December there, already the 2nd in Istanbul.
    at("2026-12-02T05:00:00.000Z");
    await task({ Made_On: null, Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=3" } });
    await run();
    const made = (await titled("Tasks", "Write offer")).map(({ fields }) => fields.Made_On);
    expect(made).toEqual([null, "2026-12-01", "2026-12-01"]);
  });

  describe("reminders", () => {
    const REMIND = { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00" };

    it("notifies the task's owner at the chosen time, once, and nobody else", async () => {
      const other = await addTestMember(ctx, "member");
      const saved = await task({ Remind_At: REMIND, Owner: other.ctx.userId });
      at("2026-12-09T05:59:59.000Z");
      await run();
      expect(await inbox(other.ctx.userId)).toEqual([]);
      at("2026-12-09T06:00:00.000Z");
      await run();
      await run();
      expect(await inbox(other.ctx.userId)).toMatchObject([
        {
          kind: "activity_reminder",
          actor: null,
          subject: {
            recordModule: "Tasks",
            recordId: saved.id,
            title: "Write offer",
            startsAt: "2026-12-10",
          },
        },
      ]);
      expect(await inbox()).toEqual([]);
    });

    it("reminds at the hour that was entered, also when it was written without its zero", async () => {
      const short = { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=7:45" };
      const made = await task({ Subject: "Made", Remind_At: short });
      const edited = await task({ Subject: "Edited", Remind_At: REMIND });
      await records.update("Tasks", edited.id, { Remind_At: short });
      const full = { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=07:45" };
      for (const { id } of [made, edited])
        expect((await records.get("Tasks", id)).fields.Remind_At).toEqual(full);
      at("2026-12-09T04:44:59.000Z");
      await run();
      expect(await inbox()).toEqual([]);
      at("2026-12-09T04:45:00.000Z");
      await run();
      expect((await inbox()).map((item) => item.subject.title).sort()).toEqual(["Edited", "Made"]);
    });

    it("follows the record: moved, completed, removed and deleted reminders stay silent", async () => {
      const moved = await task({ Subject: "Moved", Remind_At: REMIND });
      const completed = await task({ Subject: "Completed", Remind_At: REMIND });
      const cleared = await task({ Subject: "Cleared", Remind_At: REMIND });
      const deleted = await task({ Subject: "Deleted", Remind_At: REMIND });
      await records.update("Tasks", moved.id, { Due_Date: "2026-12-20" });
      await records.update("Tasks", completed.id, { Status: "Completed" });
      await records.update("Tasks", cleared.id, { Remind_At: null });
      await records.delete("Tasks", [deleted.id]);
      at("2026-12-09T07:00:00.000Z");
      await run();
      expect(await inbox()).toEqual([]);
      at("2026-12-19T07:00:00.000Z");
      await run();
      expect((await inbox()).map((item) => item.subject.title)).toEqual(["Moved"]);
    });

    it("queues one localized task email after a restart, and skips closed and deleted tasks", async () => {
      const owner = await addTestMember(ctx, "member");
      await withOrg(ctx, (tx) =>
        tx.update(schema.users).set({ uiLanguage: "en" }).where(eq(schema.users.id, owner.user.id)),
      );
      const reminders = {
        Remind_At: { ALARM: "FREQ=NONE;ACTION=EMAILANDPOPUP;TRIGGER=-P1D;TIME=09:00" },
        Owner: owner.user.id,
      };
      const open = await task(reminders);
      const closed = await task(reminders);
      const deleted = await task(reminders);
      const popup = await task({ ...reminders, Remind_At: REMIND });
      await records.update("Tasks", closed.id, { Status: "Completed" });
      await records.delete("Tasks", [deleted.id]);
      const jobs = await withOrg(ctx, (tx) =>
        tx
          .select()
          .from(schema.jobs)
          .where(
            and(
              eq(schema.jobs.organizationId, ctx.orgId),
              eq(schema.jobs.kind, "activity_reminder"),
            ),
          ),
      );
      expect(jobs).toHaveLength(4);
      expect(jobs.every(({ runAt }) => runAt.toISOString() === "2026-12-09T06:00:00.000Z")).toBe(
        true,
      );
      const sendMail = taskReminderMail(
        (language) => ({ en: "Task reminder", tr: "Görev hatırlatması" })[language],
      );
      at("2026-12-09T06:00:00.000Z");
      const payloads = jobs.map((job) =>
        catalog.validate(job.kind, job.payloadVersion, job.payload),
      );
      const deliver = (recordId: string) =>
        deliverReminder(
          { ...deps, jobQueue: new PostgresJobQueue(catalog), sendMail },
          ctx.orgId,
          payloads.find((payload) => payload.recordId === recordId) ?? {},
        );
      expect((await Promise.all([deliver(open.id), deliver(open.id)])).sort()).toEqual([
        "already_delivered",
        "delivered",
      ]);
      expect(await deliver(open.id)).toBe("already_delivered");
      expect(await deliver(closed.id)).toBe("superseded");
      expect(await deliver(deleted.id)).toBe("superseded");
      expect(await deliver(popup.id)).toBe("delivered");
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
        SELECT m.subject, m.from_list, m.to_list, b.body FROM mail_outbox o
        JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
        JOIN mail_bodies b ON b.organization_id = m.organization_id AND b.mailbox_id = m.mailbox_id
          AND b.ref = m.body_ref
        JOIN jobs j ON j.organization_id = o.organization_id AND j.idempotency_key = o.id
        WHERE o.organization_id = ${ctx.orgId} AND j.kind = 'mail_send' AND o.status = 'queued'`),
      );
      expect(rows).toEqual([
        {
          subject: "Task reminder",
          from_list: [{ address: "notifications@crm.invalid", name: "CRM" }],
          to_list: [{ address: owner.user.email }],
          body: expect.stringContaining(`/tab/Tasks/${open.id}`),
        },
      ]);
      expect((await inbox(owner.user.id)).map(({ subject }) => subject.recordId).sort()).toEqual(
        [open.id, popup.id].sort(),
      );
    });

    it("queues email-only reminders and shows one pop-up after replay when the sender is unavailable", async () => {
      const owner = await addTestMember(ctx, "member");
      const saved = await task({
        Owner: owner.user.id,
        Remind_At: { ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D;TIME=09:00" },
      });
      const sendMail = taskReminderMail(() => "Task reminder");
      async function work(queue: PostgresJobQueue, workerId: string) {
        const jobs = await queue.claim({ workerId, limit: 100, leaseMs: MINUTE });
        const job = jobs.find(
          (job) => job.organizationId === ctx.orgId && job.payload.recordId === saved.id,
        );
        if (!job) throw new Error("Task reminder job was not claimed");
        const lease = fence(job);
        await createReminderHandler({ ...deps, jobQueue: queue, sendMail }).run({
          organizationId: ctx.orgId,
          job,
          fence: lease,
          signal: new AbortController().signal,
          checkpoint: async () => {},
        });
        return lease;
      }
      async function expectOneDelivery() {
        expect(await inbox(owner.user.id)).toMatchObject([
          { kind: "activity_reminder", subject: { recordId: saved.id, emailNotSent: true } },
        ]);
        expect(await inbox()).toEqual([]);
        const { rows } = await withOrg(ctx, (tx) =>
          tx.execute(sql`
          SELECT m.subject, m.to_list FROM mail_outbox o
          JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
          WHERE o.organization_id = ${ctx.orgId}`),
        );
        expect(rows).toEqual([
          { subject: "Task reminder", to_list: [{ address: owner.user.email }] },
        ]);
        const deliveries = await withOrg(ctx, (tx) =>
          tx
            .select()
            .from(schema.activityReminders)
            .where(eq(schema.activityReminders.organizationId, ctx.orgId)),
        );
        expect(deliveries).toMatchObject([{ emailOutcome: "queued", reason: "no_mail_account" }]);
      }

      at("2026-12-09T06:00:00.000Z");
      const first = await work(deps.jobQueue as PostgresJobQueue, "first-worker");
      await expectOneDelivery();

      // The first worker stopped after committing the reminder without acknowledging its job.
      const restarted = new PostgresJobQueue(catalog, () => now.getTime());
      at("2026-12-09T06:01:01.000Z");
      await restarted.recoverExpired(100);
      at("2026-12-09T06:01:10.000Z");
      const replay = await work(restarted, "restarted-worker");
      expect(replay.id).toBe(first.id);
      expect(await restarted.succeed(replay)).toBe(true);
      await expectOneDelivery();
    });

    it("says that the email was not sent while no account can send", async () => {
      await task({ Remind_At: { ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D;TIME=09:00" } });
      at("2026-12-09T06:00:00.000Z");
      await run();
      expect((await inbox())[0]?.subject).toMatchObject({ emailNotSent: true });
      const [row] = await withOrg(systemOrgContext(ctx.orgId), (tx) =>
        tx
          .select()
          .from(schema.activityReminders)
          .where(eq(schema.activityReminders.organizationId, ctx.orgId)),
      );
      expect(row).toMatchObject({ emailOutcome: "not_sent", reason: "no_mail_account" });
    });

    it.each([
      ["closed", null, "mail_sending_closed"],
      ["test", "test@example.test", "recipient_not_allowed"],
    ] as const)("says why nothing was sent while sending is %s", async (mode, address, reason) => {
      deps.sendMail = taskReminderMail(() => "Task reminder");
      await setTestMailSending(ctx, mode, address);
      await task({ Remind_At: { ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D;TIME=09:00" } });
      at("2026-12-09T06:00:00.000Z");
      await run();
      expect((await inbox())[0]?.subject).toMatchObject({
        emailNotSent: true,
        emailReason: reason,
      });
      const [row] = await withOrg(systemOrgContext(ctx.orgId), (tx) =>
        tx
          .select()
          .from(schema.activityReminders)
          .where(eq(schema.activityReminders.organizationId, ctx.orgId)),
      );
      expect(row).toMatchObject({ emailOutcome: "not_sent", reason });
    });

    it("puts an email reminder in the outbox of an owner with a mailbox, without a pop-up", async () => {
      const repository = createInMemoryMailRepository();
      await repository.createMailbox({
        organizationId: ctx.orgId,
        id: "box",
        ownerUserId: ctx.userId,
        provider: "google",
        status: "connected",
        credentialRef: "ref",
        lastSyncAt: null,
        lastError: null,
      });
      const mailing = {
        ...deps,
        sendMail: outboxReminderMail({
          repository,
          queue: new InMemoryJobQueue(createMailJobCatalog()),
          sender: { send: async () => ({ status: "unknown" as const }) },
          recordAddressLookup: { findByAddress: async () => [] },
          canReadRecord: () => true,
        }),
      };
      handlers = [createReminderHandler(mailing), createSeriesHandler(mailing)];
      const other = await addTestMember(ctx, "member");
      const byMail = { ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D;TIME=09:00" };
      await task({ Remind_At: byMail });
      await task({ Subject: "No mailbox", Owner: other.ctx.userId, Remind_At: byMail });
      at("2026-12-09T06:00:00.000Z");
      await run();
      await run();
      const { outbox, messages } = await repository.read(ctx.orgId);
      expect(outbox).toMatchObject([{ mailboxId: "box", status: "queued" }]);
      expect(messages).toMatchObject([{ subject: "Write offer" }]);
      expect(messages[0]?.to).toEqual(messages[0]?.from);
      expect(await inbox()).toEqual([]);
      // Without a mailbox of their own the owner gets the pop-up, which says so.
      expect(await inbox(other.ctx.userId)).toMatchObject([
        { subject: { title: "No mailbox", emailNotSent: true } },
      ]);
    });

    it("reads e-mail addresses only of members of the organization (P22 #6)", async () => {
      const repository = createInMemoryMailRepository();
      await repository.createMailbox({
        organizationId: ctx.orgId,
        id: "box",
        ownerUserId: ctx.userId,
        provider: "google",
        status: "connected",
        credentialRef: "ref",
        lastSyncAt: null,
        lastError: null,
      });
      const send = outboxReminderMail({
        repository,
        queue: new InMemoryJobQueue(createMailJobCatalog()),
        sender: { send: async () => ({ status: "unknown" as const }) },
        recordAddressLookup: { findByAddress: async () => [] },
        canReadRecord: () => true,
      });
      const { ctx: elsewhere } = await createTestOrganization();
      const record = { id: "t1", fields: { Owner: ctx.userId, Subject: "Member check" } };
      // A user of another organization is no recipient here.
      expect(
        await send(ctx, {
          module: "Tasks",
          record,
          to: [{ userId: elsewhere.userId, address: null }],
          idempotencyKey: "outsider",
          requestedAt: new Date().toISOString(),
        }),
      ).toBe("not_sent");
      const unsendable = { userId: null, address: "ıletişim@örnek.test" };
      await expect(
        send(ctx, {
          module: "Tasks",
          record,
          to: [unsendable],
          idempotencyKey: "unsendable",
          requestedAt: new Date().toISOString(),
        }),
      ).resolves.toBe("not_sent");
      const member = await addTestMember(ctx, "member");
      expect(
        await send(ctx, {
          module: "Tasks",
          record,
          to: [
            { userId: member.ctx.userId, address: null },
            unsendable,
            { userId: elsewhere.userId, address: null },
          ],
          idempotencyKey: "member",
          requestedAt: new Date().toISOString(),
        }),
      ).toBe("queued");
      const { messages } = await repository.read(ctx.orgId);
      expect(messages.at(-1)?.to).toEqual([{ address: member.user.email }]);
    });

    it("delivers both reminders of a meeting, each at its own time", async () => {
      const own = async () =>
        (await inbox()).filter((item) => item.subject.title === "Two reminders").length;
      const meeting = await records.create("Events", {
        Event_Title: "Two reminders",
        Meeting_Venue__s: "Client location",
        Owner: ctx.userId,
        Start_DateTime: "2026-12-05T10:00:00.000Z",
        End_DateTime: "2026-12-05T11:00:00.000Z",
        Remind_At: [
          { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT15M" },
          { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D" },
        ],
      });
      at("2026-12-04T10:00:00.000Z");
      await run();
      expect(await own()).toBe(1);
      // Taking the delivered one out moves nothing: the other still comes once.
      await records.update("Events", meeting.id, {
        Remind_At: [{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT15M" }],
      });
      at("2026-12-05T09:45:00.000Z");
      await run();
      await run();
      expect(await own()).toBe(2);
    });

    it("delivers a reminder missed during downtime once, and repeats go on from now", async () => {
      await task({ Remind_At: { ALARM: "FREQ=DAILY;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00" } });
      at("2026-12-12T12:00:00.000Z");
      await run();
      expect(await inbox()).toHaveLength(1);
      at("2026-12-13T06:00:00.000Z");
      await run();
      expect(await inbox()).toHaveLength(2);
    });

    it("reminds the host and the participants of a meeting, and the owner of a call", async () => {
      const guest = await addTestMember(ctx, "member");
      await records.create("Events", {
        Event_Title: "Site visit",
        Meeting_Venue__s: "Client location",
        Owner: ctx.userId,
        Start_DateTime: "2026-12-05T10:00:00.000Z",
        End_DateTime: "2026-12-05T11:00:00.000Z",
        Participants: [
          { type: "user", id: guest.ctx.userId, name: "Guest", email: "guest@example.test" },
          { type: "email", id: null, name: "Outside", email: "outside@example.test" },
        ],
        Remind_At: [{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT15M" }],
        Remind_Participants: [{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT5M" }],
      });
      await records.create("Calls", {
        Subject: "Ring back",
        Owner: ctx.userId,
        Call_Type: "Outbound",
        Outgoing_Call_Status: "Scheduled",
        Call_Start_Time: "2026-12-05T10:00:00.000Z",
        Reminder: "30 mins",
      });
      at("2026-12-05T09:30:00.000Z");
      await run();
      expect((await inbox()).map((item) => item.subject.title)).toEqual(["Ring back"]);
      at("2026-12-05T09:45:00.000Z");
      await run();
      expect((await inbox()).map((item) => item.subject.title)).toContain("Site visit");
      expect(await inbox(guest.ctx.userId)).toEqual([]);
      at("2026-12-05T09:55:00.000Z");
      await run();
      // The outside participant has no account here, so theirs is an email that cannot be sent.
      expect(await inbox(guest.ctx.userId)).toHaveLength(1);
    });

    it("finds a reminder no observer saw and never repeats a delivered one", async () => {
      await recordsWith().create("Tasks", {
        Subject: "Imported",
        Owner: ctx.userId,
        Due_Date: "2026-12-02",
        Remind_At: REMIND,
      });
      at("2026-12-01T08:30:00.000Z");
      const own = async () =>
        (await inbox()).filter((item) => item.subject.title === "Imported").length;
      await records.update("Tasks", (await titled("Tasks", "Imported"))[0]?.id ?? "", {
        Remind_At: { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=12:00" },
      });
      at("2026-12-01T09:00:00.000Z");
      await reconcileActivities(deps, ctx.orgId);
      await run();
      expect(await own()).toBe(1);
      await reconcileActivities(deps, ctx.orgId);
      await run();
      expect(await own()).toBe(1);
    });
  });

  describe("repeating activities", () => {
    const DAILY = { RRULE: "FREQ=DAILY;INTERVAL=1" };

    it("makes the next occurrences and adds one as each day passes", async () => {
      await task({ Recurring_Activity: DAILY, Priority: "High" });
      await run();
      expect(await days()).toEqual([
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
        "2026-12-14",
        "2026-12-15",
      ]);
      const second = (await titled("Tasks", "Write offer"))[1];
      expect(second?.fields).toMatchObject({ Priority: "High", Status: "Not Started" });
      at("2026-12-10T22:00:00.000Z"); // 01:00 on the 11th in Istanbul
      await run();
      expect((await days()).at(-1)).toBe("2026-12-15");
      at("2026-12-11T21:00:00.000Z");
      await run();
      expect((await days()).at(-1)).toBe("2026-12-16");
    });

    it("names the repeat rule as the author in the history", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      const second = (await titled("Tasks", "Write offer"))[1];
      const history = await createFixtureRecordHistoryService(ctx, { system: true }).list(
        "Tasks",
        second?.id ?? "",
        { perPage: 10 },
      );
      expect(history.events.at(-1)).toMatchObject({
        kind: "record_created",
        actor: { name: "Recurring activity" },
        source: "recurrence",
      });
    });

    it("stops at the chosen number and does not make up for missed days", async () => {
      await task({ Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=3" } });
      await run();
      expect(await days()).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
      await task({ Subject: "Weekly", Recurring_Activity: { RRULE: "FREQ=WEEKLY;INTERVAL=1" } });
      at("2027-02-01T08:00:00.000Z");
      await run();
      expect((await days("Weekly")).slice(0, 2)).toEqual(["2026-12-10", "2027-02-04"]);
    });

    const seriesRow = async () =>
      (
        await withOrg(ctx, (tx) =>
          tx
            .select()
            .from(schema.activitySeries)
            .where(eq(schema.activitySeries.organizationId, ctx.orgId)),
        )
      )[0];
    /** Runs what is due day by day, as the worker does. */
    const dailyUntil = async (last: string) => {
      for (; now < new Date(last); at(new Date(now.getTime() + 15 * DAY).toISOString()))
        await run();
      await run();
    };

    it.each([
      // The 31st of a month without one is its last day, and counts also when it had passed.
      ["FREQ=MONTHLY;INTERVAL=1;COUNT=4", ["2027-01-31", "2027-03-31", "2027-04-30"]],
      ["FREQ=MONTHLY;INTERVAL=1;COUNT=3", ["2027-01-31", "2027-03-31"]],
    ])("keeps the end of a monthly series that starts in the past: %s", async (RRULE, dates) => {
      at("2027-03-01T08:00:00.000Z");
      await task({ Due_Date: "2027-01-31", Recurring_Activity: { RRULE } });
      await run();
      expect(await days()).toEqual(dates);
      await dailyUntil("2027-08-01T08:00:00.000Z");
      expect(await days()).toEqual(dates);
    });

    it("adds only the missing date to a series made when short months were left out", async () => {
      at("2027-01-31T08:00:00.000Z");
      await task({
        Due_Date: "2027-01-31",
        Recurring_Activity: { RRULE: "FREQ=MONTHLY;INTERVAL=1;COUNT=5" },
      });
      const series = await seriesRow();
      const old = ["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"];
      for (const date of old.slice(1)) {
        const { id } = await recordsWith().create("Tasks", {
          Subject: "Write offer",
          Status: "Not Started",
          Due_Date: date,
        });
        await withOrg(ctx, (tx) =>
          tx.insert(schema.activityOccurrences).values({
            organizationId: ctx.orgId,
            seriesId: series?.id ?? "",
            recordModule: "Tasks",
            occursAtWall: `${date}T00:00`,
            recordId: id,
            createdAt: now,
          }),
        );
      }
      await withOrg(ctx, (tx) =>
        tx
          .update(schema.activitySeries)
          .set({ clampsShortMonths: false })
          .where(eq(schema.activitySeries.organizationId, ctx.orgId)),
      );
      await dailyUntil("2027-12-31T08:00:00.000Z");
      expect(await days()).toEqual([...old, "2027-08-31"]);
    });

    it("ends a series from before the change on its old last date", async () => {
      at("2026-12-27T08:00:00.000Z");
      await task({
        Due_Date: "2025-03-29",
        Recurring_Activity: { RRULE: "FREQ=MONTHLY;INTERVAL=11;COUNT=7" },
      });
      // Series that were there when the column came are marked by its default.
      await withOrg(ctx, (tx) =>
        tx
          .update(schema.activitySeries)
          .set({ clampsShortMonths: false })
          .where(eq(schema.activitySeries.organizationId, ctx.orgId)),
      );
      for (const day of ["2026-12-27", "2027-01-30", "2028-01-30", "2029-01-30", "2032-01-01"]) {
        at(`${day}T08:00:00.000Z`);
        await run();
      }
      expect(await days()).toEqual(
        ["2025-03-29", "2027-01-29", "2027-12-29", "2028-11-29", "2029-10-29"].concat([
          "2030-09-29",
          "2031-08-29",
        ]),
      );
    });

    it("leaves a series finished that had made its last date before the change", async () => {
      await task({
        Due_Date: "2027-01-10",
        Recurring_Activity: { RRULE: "FREQ=MONTHLY;BYMONTHDAY=15;COUNT=2" },
      });
      await run();
      await withOrg(ctx, (tx) =>
        tx
          .update(schema.activitySeries)
          .set({ clampsShortMonths: false })
          .where(eq(schema.activitySeries.organizationId, ctx.orgId)),
      );
      await dailyUntil("2027-04-01T08:00:00.000Z");
      expect(await days()).toEqual(["2027-01-10", "2027-01-15"]);
    });

    it("a crash between the record and its row makes no second record", async () => {
      await task({ Recurring_Activity: DAILY });
      let crash = true;
      const flaky: ActivityAutomationDeps = {
        ...deps,
        recordServiceFor: (system) => {
          const service = deps.recordServiceFor(system);
          return {
            ...service,
            create: async (...input: Parameters<RecordService["create"]>) => {
              const created = await service.create(...input);
              if (crash) throw new Error("the process died here");
              return created;
            },
          } as RecordService;
        },
      };
      handlers = [createReminderHandler(flaky), createSeriesHandler(flaky)];
      const first = await run();
      expect(first.failures.length).toBeGreaterThan(0);
      // The orphan names its series, so the search for missed activities leaves it alone.
      await reconcileActivities(deps, ctx.orgId);
      crash = false;
      now = new Date(now.getTime() + 60 * MINUTE);
      await run();
      expect(new Set(await days()).size).toBe((await days()).length);
      expect(await days()).toHaveLength(6);
    });

    it("gives every occurrence its own reminder", async () => {
      await task({
        Recurring_Activity: DAILY,
        Remind_At: { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=DATE-TIME:2026-12-09T06:00:00.000Z" },
      });
      await run();
      at("2026-12-10T06:00:00.000Z");
      await run();
      expect(await inbox()).toHaveLength(2);
    });

    it("turning Repeat off removes the later ones and keeps this and the earlier ones", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      const third = (await titled("Tasks", "Write offer"))[2];
      await records.update("Tasks", third?.id ?? "", { Recurring_Activity: null });
      expect(await days()).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
      now = new Date(now.getTime() + 30 * DAY);
      await run();
      expect(await days()).toHaveLength(3);
    });

    it("a changed rule starts again from the edited occurrence", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      const second = (await titled("Tasks", "Write offer"))[1];
      await records.update("Tasks", second?.id ?? "", {
        Recurring_Activity: { RRULE: "FREQ=WEEKLY;INTERVAL=1;COUNT=2" },
      });
      await run();
      expect(await days()).toEqual(["2026-12-10", "2026-12-11", "2026-12-18"]);
    });

    /** A member who may do these things with tasks, and writes with their own rights. */
    const member = async (
      tasks: readonly ("view" | "create" | "edit" | "delete")[],
      observer?: RecordWriteObserver,
    ) => {
      const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
      const { id, permissions } = await cloneProfile(ctx, {
        sourceProfileId: standard?.id ?? "",
        name: `Tasks ${tasks.join()}`,
      });
      const { user, ctx: own } = await addAccessTestMember(ctx, { profile: id });
      const Tasks = { view: true, create: false, edit: false, delete: false };
      for (const action of tasks) Tasks[action] = true;
      const modules = { ...permissions.modules, Tasks };
      await updateProfile(ctx, { profileId: id, permissions: { ...permissions, modules } });
      const service = createFixtureRecordService(own, {
        now: () => now,
        listMemberIds: () => listMemberIds(ctx.orgId),
        access: () => getAccessSnapshot(own),
        writeObserver: observer ?? activityWriteObserver(own, deps),
      });
      return { userId: user.id, records: service };
    };
    const refused = { code: "permission_denied", messageKey: "seriesNotAllowed" };

    it.each([
      ["Events", "Event_Title"],
      ["Tasks", "Subject"],
    ] as const)("keeps what a person may not open in a series of %s", async (module, title) => {
      await storeRecords();
      await putModuleDefaults(ctx, { defaults: [{ module: "Contacts", level: "private" }] });
      const { userId, records: own } = await member(["view", "create", "edit"]);
      const contact = async (Last_Name: string, Owner: string) => {
        const { id } = await records.create("Contacts", { Last_Name, Owner });
        return { module: "Contacts", id };
      };
      const [closed, open] = [await contact("Closed", ctx.userId), await contact("Open", userId)];
      const invited = ({ id }: { id: string }) => ({
        type: "contact",
        id,
        name: "Guest",
        email: null,
      });
      const rule = { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=8" };
      const first = await records.create(module, {
        ...{ [title]: "Demo", Owner: userId, Recurring_Activity: rule },
        ...(module === "Events"
          ? {
              ...{ Meeting_Venue__s: "Client location", Participants: [invited(closed)] },
              Start_DateTime: "2026-12-10T10:00:00.000Z",
              End_DateTime: "2026-12-10T11:00:00.000Z",
            }
          : { Due_Date: "2026-12-10", Who_Id: closed }),
      } as RecordInput);
      await run();
      const field = module === "Events" ? "Participants" : "Who_Id";
      const shown = (await own.get(module, first.id)).fields[field];
      expect(JSON.stringify(shown)).not.toContain(closed.id);
      const change = {
        Description: "Bring the plans",
        [field]: module === "Events" ? [...(shown as object[]), invited(open)] : shown,
      } as RecordInput;
      // One commit, as the form saves it.
      await own.atomically?.(async () => {
        await own.update(module, first.id, change);
        const fields = Object.keys(change);
        return applyToUpcoming(deps, ctx.orgId, own, module, first.id, fields);
      });
      for (const day of ["2026-12-13", "2026-12-16", "2026-12-18"]) {
        at(`${day}T12:00:00.000Z`);
        await run();
      }
      const made = await titled(module, "Demo");
      expect(made).toHaveLength(8);
      for (const { id, fields } of made) {
        expect(fields.Description).toBe("Bring the plans");
        const held = JSON.stringify(fields[field]);
        expect(held).toContain(closed.id);
        if (module === "Events") expect(held).toContain(open.id);
        expect(JSON.stringify((await own.get(module, id)).fields)).not.toContain(closed.id);
      }
    });
    const WEEKLY = { RRULE: "FREQ=WEEKLY;INTERVAL=1;COUNT=2" };

    it("refuses a changed rule to somebody who may not delete the later ones", async () => {
      const { userId, records: own } = await member(["view", "create", "edit"]);
      const saved = await task({ Recurring_Activity: DAILY, Owner: userId });
      await run();
      const before = await days();
      for (const rule of [null, WEEKLY])
        await expect(
          own.update("Tasks", saved.id, { Priority: "Low", Recurring_Activity: rule }),
        ).rejects.toMatchObject(refused);
      expect(await days()).toEqual(before);
      const { fields } = await records.get("Tasks", saved.id);
      expect(fields).toMatchObject({ Recurring_Activity: DAILY });
      expect(fields.Priority).not.toBe("Low");
      // The same rule again changes nothing for the others.
      await own.update("Tasks", saved.id, { Priority: "Low", Recurring_Activity: DAILY });
    });

    it("refuses a rule to somebody who may not make tasks", async () => {
      const { userId, records: own } = await member(["view", "edit", "delete"]);
      const saved = await task({ Owner: userId });
      await expect(
        own.update("Tasks", saved.id, { Recurring_Activity: WEEKLY }),
      ).rejects.toMatchObject(refused);
    });

    it("changes a rule for somebody who may delete and make the later ones", async () => {
      const { userId, records: own } = await member(["view", "create", "edit", "delete"]);
      const saved = await task({ Recurring_Activity: DAILY, Owner: userId });
      await run();
      await own.update("Tasks", saved.id, { Recurring_Activity: WEEKLY });
      await run();
      expect(await days()).toEqual(["2026-12-10", "2026-12-17"]);
    });

    it("changes and deletes all later ones or none, and the template with them", async () => {
      await putModuleDefaults(ctx, { defaults: [{ module: "Tasks", level: "private" }] });
      const { userId, records: own } = await member(["view", "create", "edit", "delete"]);
      const saved = await task({ Recurring_Activity: DAILY, Owner: userId, Priority: "High" });
      await run();
      const all = await titled("Tasks", "Write offer");
      // One in the middle belongs to somebody else now.
      await records.update("Tasks", all[3]?.id ?? "", { Owner: ctx.userId });
      await own.update("Tasks", saved.id, { Priority: "Low" });
      const priorities = async () =>
        (await titled("Tasks", "Write offer")).map(({ fields }) => fields.Priority);
      await expect(
        applyToUpcoming(deps, ctx.orgId, own, "Tasks", saved.id, ["Priority"]),
      ).rejects.toMatchObject(refused);
      await expect(deleteFromHere(deps, ctx.orgId, own, "Tasks", saved.id)).rejects.toMatchObject(
        refused,
      );
      await expect(
        own.update("Tasks", saved.id, { Recurring_Activity: null }),
      ).rejects.toMatchObject(refused);
      expect(await priorities()).toEqual(["Low", ...Array(5).fill("High")]);
      at("2026-12-12T08:00:00.000Z");
      await run();
      expect((await priorities()).slice(1).every((priority) => priority === "High")).toBe(true);
      expect((await priorities()).length).toBeGreaterThan(6);
    });

    /** Every way in which somebody can write a rule into a record. */
    const ways: Record<string, (own: RecordService, id: string, twin: string) => Promise<unknown>> =
      {
        update: (own, id) => own.update("Tasks", id, { Recurring_Activity: null }),
        merge: (own, id, twin) =>
          own.merge("Tasks", {
            masterId: id,
            duplicateIds: [twin],
            values: { Recurring_Activity: null },
          }),
        "a unit of many writes": (own, id) =>
          (own.atomically ?? ((work) => work()))(() =>
            own.update("Tasks", id, { Recurring_Activity: null }),
          ),
      };
    const waysIn = [false, true].flatMap((stored) =>
      Object.keys(ways).map((way) => [way, stored] as const),
    );
    it.each(waysIn)(
      "asks for the rights to the later ones: %s, stored: %s",
      async (way, stored) => {
        if (stored) await storeRecords();
        const { userId, records: own } = await member(["view", "create", "edit"]);
        const saved = await task({ Recurring_Activity: DAILY, Owner: userId });
        await run();
        const { id: twin } = await task({ Subject: "Twin", Owner: userId });
        const before = await days();
        expect(before).toHaveLength(6);
        const { fields } = await records.get("Tasks", saved.id);
        await expect(ways[way]?.(own, saved.id, twin)).rejects.toMatchObject(refused);
        expect(await days()).toEqual(before);
        expect((await records.get("Tasks", saved.id)).fields).toEqual(fields);
        expect((await records.get("Tasks", twin)).fields.Subject).toBe("Twin");
        // The same way with the rights to it: the later ones go with the write itself.
        const all = await member(["view", "create", "edit", "delete"]);
        for (const id of [...(await titled("Tasks", "Write offer")).map(({ id }) => id), twin])
          await records.update("Tasks", id, { Owner: all.userId });
        await ways[way]?.(all.records, saved.id, twin);
        expect(await days()).toEqual(before.slice(0, 1));
        expect(await seriesInfo(deps, ctx.orgId, "Tasks", saved.id)).toBeNull();
        at("2026-12-20T08:00:00.000Z");
        await run();
        expect(await days()).toEqual(before.slice(0, 1));
      },
    );

    it.each([false, true])(
      "asks for the right to make tasks when a date starts a waiting rule, stored: %s",
      async (stored) => {
        if (stored) await storeRecords();
        const { userId, records: own } = await member(["view", "edit", "delete"]);
        const saved = await task({ Recurring_Activity: DAILY, Due_Date: null, Owner: userId });
        await run();
        await expect(
          own.update("Tasks", saved.id, { Due_Date: "2026-12-10" }),
        ).rejects.toMatchObject(refused);
        await run();
        await reconcileActivities(deps, ctx.orgId);
        await run();
        expect(await days()).toEqual([null]);
        // Whatever starts nothing needs no such right.
        await own.update("Tasks", saved.id, { Priority: "Low" });
        const all = await member(["view", "create", "edit", "delete"]);
        await records.update("Tasks", saved.id, { Owner: all.userId });
        await all.records.update("Tasks", saved.id, { Due_Date: "2026-12-10" });
        await run();
        expect(await days()).toHaveLength(6);
      },
    );

    it("starts nothing from a write that is told late, after somebody turned Repeat off", async () => {
      await storeRecords();
      const saved = await task({ Recurring_Activity: DAILY });
      await run();
      const [record] = await titled("Tasks", "Write offer");
      if (!record) throw new Error("expected the task");
      await records.update("Tasks", saved.id, { Recurring_Activity: null });
      await activityWriteObserver(ctx, deps).afterWrite({
        ...{ id: "late", module: "Tasks", kind: "edit", record, previous: record },
      } as never);
      await run();
      await reconcileActivities(deps, ctx.orgId);
      await run();
      expect(await days()).toEqual(["2026-12-10"]);
      expect(await seriesInfo(deps, ctx.orgId, "Tasks", saved.id)).toBeNull();
    });

    it("tells code what it changed in a series, and nothing of a write that was refused", async () => {
      await storeRecords();
      const answers = async (own: typeof records, id: string) => {
        const gate = recordGate({
          ...{ person: async () => ctx, records: () => own },
          describeError: async (_ctx, error) => ({ message: error.message }),
        });
        const values = { Recurring_Activity: null, Priority: "High" };
        const seen = { Recurring_Activity: DAILY, Priority: "High" };
        return JSON.parse(
          await gate.call(JSON.stringify(["update", "Tasks", id, values, { seen }])),
        );
      };
      const limited = await member(["view", "edit"]);
      const { id } = await task({
        ...{ Recurring_Activity: DAILY, Priority: "High", Owner: limited.userId },
      });
      await run();
      const before = await days();
      expect(before.length).toBeGreaterThan(1);
      const refusal = await answers(limited.records, id);
      expect(refusal).toHaveProperty("error");
      expect(refusal).not.toHaveProperty("written");
      expect(await days()).toEqual(before);
      expect(await answers(records, id)).toMatchObject({
        written: { Recurring_Activity: true, Priority: false },
      });
      await run();
      expect(await days()).toHaveLength(1);
    });

    it("leaves record, series and later ones as they were when the approval is refused", async () => {
      await storeRecords();
      await task({ Recurring_Activity: DAILY, Priority: "High" });
      await run();
      const before = await titled("Tasks", "Write offer");
      const tables = async () =>
        withOrg(ctx, async (tx) => ({
          series: await tx
            .select({
              id: schema.activitySeries.id,
              status: schema.activitySeries.status,
              rule: schema.activitySeries.rule,
              template: schema.activitySeries.template,
              updatedAt: schema.activitySeries.updatedAt,
            })
            .from(schema.activitySeries)
            .where(eq(schema.activitySeries.organizationId, ctx.orgId)),
          occurrences: await tx
            .select()
            .from(schema.activityOccurrences)
            .where(eq(schema.activityOccurrences.organizationId, ctx.orgId))
            .orderBy(schema.activityOccurrences.occursAtWall),
        }));
      const kept = await tables();
      at(new Date(now.getTime() + 60_000).toISOString());
      const own = recordsWith({
        writeObserver: {
          ...activityWriteObserver(ctx, deps),
          submit: async () => {
            throw new Error("no approval request");
          },
        },
      });
      const third = before[2]?.id ?? "";
      const tries = [
        () => own.update("Tasks", third, { Recurring_Activity: null }),
        () => own.update("Tasks", third, { Recurring_Activity: WEEKLY }),
        () =>
          own.create("Tasks", {
            Subject: "New",
            Due_Date: "2026-12-10",
            Recurring_Activity: DAILY,
          }),
        () => applyToUpcoming(deps, ctx.orgId, own, "Tasks", third, ["Description"]),
        () => deleteFromHere(deps, ctx.orgId, own, "Tasks", third),
      ];
      await records.update("Tasks", third, { Description: "Mine" });
      const current = await titled("Tasks", "Write offer");
      for (const attempt of tries) {
        await expect(attempt()).rejects.toThrow("no approval request");
        expect(await tables()).toEqual(kept);
        expect(await titled("Tasks", "Write offer")).toEqual(current);
      }
    });

    it.each([false, true])(
      "changes this and the later ones together or not at all, stored: %s",
      async (stored) => {
        if (stored) await storeRecords();
        const saved = await task({ Recurring_Activity: DAILY, Description: "Old" });
        await run();
        const later = (await titled("Tasks", "Write offer")).at(-1);
        const both = (text: string) =>
          own.atomically?.(async () => {
            await own.update("Tasks", saved.id, { Description: text });
            return applyToUpcoming(deps, ctx.orgId, own, "Tasks", saved.id, ["Description"]);
          });
        const texts = async () =>
          (await titled("Tasks", "Write offer")).map(({ fields }) => fields.Description);
        let locked: string | undefined = later?.id;
        const own = recordsWith({
          writeObserver: {
            ...activityWriteObserver(ctx, deps),
            assertEditable: async ({ ids }: { ids: readonly string[] }) => {
              if (locked && ids.includes(locked)) throw new RecordLockedError("Locked");
            },
          },
        });
        await expect(both("New")).rejects.toMatchObject(refused);
        expect(new Set(await texts())).toEqual(new Set(["Old"]));
        locked = undefined;
        expect(await both("New")).toBe(5);
        expect(new Set(await texts())).toEqual(new Set(["New"]));
      },
    );

    it("lets nobody take a later one over between the check and the removal", async () => {
      await storeRecords();
      await putModuleDefaults(ctx, { defaults: [{ module: "Tasks", level: "private" }] });
      const observer = activityWriteObserver(ctx, deps);
      // Another request, which is no part of the write that is being checked.
      const elsewhere = AsyncLocalStorage.snapshot();
      const { userId, records: own } = await member(["view", "create", "edit", "delete"], {
        ...observer,
        companion: async (events, rights) => {
          const found = await observer.companion?.(events, rights);
          taken = elsewhere(() => records.update("Tasks", later, { Owner: ctx.userId })).then(
            () => "changed",
            () => "gone",
          );
          await new Promise((resolve) => setTimeout(resolve, 100));
          return found ?? { remove: [] };
        },
      });
      let taken: Promise<string> | undefined;
      const saved = await task({ Recurring_Activity: DAILY, Owner: userId });
      await run();
      const later = (await titled("Tasks", "Write offer"))[3]?.id ?? "";
      await own.update("Tasks", saved.id, { Recurring_Activity: null });
      expect(await taken).toBe("gone");
      expect(await days()).toEqual(["2026-12-10"]);
    });

    it("stores the later ones and the template in one transaction", async () => {
      await storeRecords();
      const saved = await task({ Recurring_Activity: DAILY, Priority: "High" });
      await run();
      const failing: RecordService = {
        ...records,
        storeWithUnit: (work) =>
          records.storeWithUnit?.(async (tx) => {
            await work(tx);
            throw new Error("the database went away");
          }) ?? false,
      };
      const before = await titled("Tasks", "Write offer");
      await records.update("Tasks", saved.id, { Priority: "Low" });
      await expect(
        applyToUpcoming(deps, ctx.orgId, failing, "Tasks", saved.id, ["Priority"]),
      ).rejects.toThrow("the database went away");
      await expect(deleteFromHere(deps, ctx.orgId, failing, "Tasks", saved.id)).rejects.toThrow(
        "the database went away",
      );
      expect((await titled("Tasks", "Write offer")).slice(1)).toEqual(before.slice(1));
      expect(await seriesInfo(deps, ctx.orgId, "Tasks", saved.id)).toMatchObject({ upcoming: 5 });
      await applyToUpcoming(deps, ctx.orgId, records, "Tasks", saved.id, ["Priority"]);
      at("2026-12-12T08:00:00.000Z");
      await run();
      const priorities = (await titled("Tasks", "Write offer")).map(
        ({ fields }) => fields.Priority,
      );
      expect(priorities.length).toBeGreaterThan(6);
      expect(new Set(priorities)).toEqual(new Set(["Low"]));
    });

    it("makes nothing from a series that ended while its occurrences were being made", async () => {
      await storeRecords();
      const saved = await task({ Recurring_Activity: DAILY });
      let made = 0;
      const slow: ActivityAutomationDeps = {
        ...deps,
        recordServiceFor: (system) => {
          const service = deps.recordServiceFor(system);
          return {
            ...service,
            create: async (...input: Parameters<RecordService["create"]>) => {
              if (++made === 3)
                await records.update("Tasks", saved.id, { Recurring_Activity: null });
              return service.create(...input);
            },
          } as RecordService;
        },
      };
      handlers = [createReminderHandler(slow), createSeriesHandler(slow)];
      await run();
      expect(await days()).toEqual(["2026-12-10"]);
    });

    it("keeps what two people change in the template at the same time", async () => {
      const saved = await task({ Recurring_Activity: DAILY, Priority: "High" });
      await run();
      await records.update("Tasks", saved.id, { Priority: "Low", Description: "Both" });
      await Promise.all(
        ["Priority", "Description"].map((field) =>
          applyToUpcoming(deps, ctx.orgId, recordsWith(), "Tasks", saved.id, [field]),
        ),
      );
      at("2026-12-13T08:00:00.000Z");
      await run();
      expect((await titled("Tasks", "Write offer")).at(-1)?.fields).toMatchObject({
        Priority: "Low",
        Description: "Both",
      });
    });

    it("copies an edit to the later ones and to those still to come, only when asked", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      const second = (await titled("Tasks", "Write offer"))[1];
      if (!second) throw new Error("expected an occurrence");
      await records.update("Tasks", second.id, { Priority: "Low" });
      const priorities = async () =>
        (await titled("Tasks", "Write offer")).map((record) => record.fields.Priority ?? null);
      expect((await priorities()).filter((value) => value === "Low")).toHaveLength(1);
      expect((await seriesInfo(deps, ctx.orgId, "Tasks", second.id))?.upcoming).toBe(4);
      expect(
        await applyToUpcoming(deps, ctx.orgId, records, "Tasks", second.id, [
          "Priority",
          "Due_Date",
        ]),
      ).toBe(4);
      at("2026-12-12T08:00:00.000Z");
      await run();
      expect((await priorities()).slice(1).every((value) => value === "Low")).toBe(true);
      expect(new Set(await days()).size).toBe((await days()).length);
    });

    it("deletes one occurrence for good, or this one and the later ones", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      const all = await titled("Tasks", "Write offer");
      await records.delete("Tasks", [all[1]?.id ?? ""]);
      at("2026-12-11T08:00:00.000Z");
      await run();
      expect(await days()).not.toContain("2026-12-11");
      expect(await deleteFromHere(deps, ctx.orgId, records, "Tasks", all[3]?.id ?? "")).toBe(3);
      expect(await days()).toEqual(["2026-12-10", "2026-12-12"]);
      expect(await seriesInfo(deps, ctx.orgId, "Tasks", all[0]?.id ?? "")).toBeNull();
    });

    it("ends when every occurrence was deleted", async () => {
      await task({ Recurring_Activity: DAILY });
      await run();
      await records.delete(
        "Tasks",
        (await titled("Tasks", "Write offer")).map((record) => record.id),
      );
      at("2026-12-12T08:00:00.000Z");
      await run();
      expect(await days()).toEqual([]);
    });

    it("keeps an all-day meeting one day long", async () => {
      await records.create("Events", {
        Event_Title: "Fair",
        Meeting_Venue__s: "Client location",
        Owner: ctx.userId,
        All_day: true,
        Start_DateTime: "2026-12-07T00:00:00.000Z",
        End_DateTime: "2026-12-07T00:00:00.000Z",
        Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=2" },
      });
      await run();
      expect((await titled("Events", "Fair"))[1]?.fields).toMatchObject({
        Start_DateTime: "2026-12-08T00:00:00.000Z",
        End_DateTime: "2026-12-08T23:59:59.000Z",
      });
    });

    it("repeats a meeting at the same local time and moves the later ones by time of day", async () => {
      const meeting = await records.create("Events", {
        Event_Title: "Weekly sync",
        Meeting_Venue__s: "Client location",
        Owner: ctx.userId,
        Start_DateTime: "2026-12-07T07:00:00.000Z",
        End_DateTime: "2026-12-07T07:30:00.000Z",
        Recurring_Activity: { RRULE: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TH;COUNT=4" },
      });
      await run();
      const times = async () =>
        (await titled("Events", "Weekly sync")).map((record) => [
          record.fields.Start_DateTime,
          record.fields.End_DateTime,
        ]);
      expect((await times()).map(([start]) => start)).toEqual([
        "2026-12-07T07:00:00.000Z",
        "2026-12-10T07:00:00.000Z",
        "2026-12-14T07:00:00.000Z",
        "2026-12-17T07:00:00.000Z",
      ]);
      await records.update("Events", meeting.id, {
        Start_DateTime: "2026-12-07T12:00:00.000Z",
        End_DateTime: "2026-12-07T13:00:00.000Z",
      });
      await applyToUpcoming(deps, ctx.orgId, records, "Events", meeting.id, ["Start_DateTime"]);
      expect((await times())[3]).toEqual(["2026-12-17T12:00:00.000Z", "2026-12-17T13:00:00.000Z"]);
    });

    it("makes later meetings at the new time of day, and no day twice", async () => {
      await records.create("Events", {
        Event_Title: "Daily sync",
        Meeting_Venue__s: "Client location",
        Owner: ctx.userId,
        Start_DateTime: "2026-12-07T06:00:00.000Z",
        End_DateTime: "2026-12-07T06:30:00.000Z",
        Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=1" },
      });
      await run();
      const starts = async () =>
        (await titled("Events", "Daily sync")).map(({ fields }) => fields.Start_DateTime);
      // The third one is moved, with the later ones; the second is still to come at the old time.
      const third = (await titled("Events", "Daily sync"))[2]?.id ?? "";
      await records.update("Events", third, {
        Start_DateTime: "2026-12-09T08:00:00.000Z",
        End_DateTime: "2026-12-09T08:30:00.000Z",
      });
      await applyToUpcoming(deps, ctx.orgId, records, "Events", third, ["Start_DateTime"]);
      for (const day of ["07", "08", "09", "10"]) {
        at(`2026-12-${day}T09:00:00.000Z`);
        await run();
      }
      const made = await starts();
      expect(made.length).toBeGreaterThan(8);
      expect(made).toEqual(
        made.map(
          (_, index) =>
            `2026-12-${String(7 + index).padStart(2, "0")}T0${index < 2 ? 6 : 8}:00:00.000Z`,
        ),
      );
    });

    it.each([15, 29])("makes as many monthly tasks as chosen, also on day %s", async (day) => {
      await task({
        Due_Date: "2027-01-10",
        Recurring_Activity: { RRULE: `FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=${day};COUNT=3` },
      });
      await run();
      expect(await days()).toEqual([
        "2027-01-10",
        `2027-01-${day}`,
        day === 15 ? "2027-02-15" : "2027-02-28",
      ]);
    });

    it.each([1, 2, 3, 4])(
      "keeps rights, records and series together through random work %i",
      async (seed) => {
        await storeRecords();
        let state = seed;
        const random = (below: number) => {
          state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
          return Math.floor((state / 4_294_967_296) * below);
        };
        const one = <T>(values: readonly T[]): T => values[random(values.length)] as T;
        await putModuleDefaults(ctx, {
          defaults: [{ module: "Tasks", level: "public_read_write_delete" }],
        });
        let fails = false;
        const told: Parameters<RecordWriteObserver["afterWrite"]>[0][] = [];
        const plain = activityWriteObserver(ctx, deps);
        const observer: RecordWriteObserver = {
          ...plain,
          async submit() {
            if (fails) throw new Error("no approval request");
          },
          async afterWrite(event) {
            told.push(event);
            // Some of what is due after a write is lost, or comes only later.
            if (random(3)) await plain.afterWrite(event);
          },
        };
        const full = await member(["view", "create", "edit", "delete"], observer);
        const editor = await member(["view", "edit"], observer);
        const rules = [null, DAILY, WEEKLY, { RRULE: "FREQ=DAILY;INTERVAL=2;COUNT=4" }];
        const dates = [null, "2026-12-10", "2026-12-12", "2026-12-20"];
        const look = async () => {
          const stored = await withOrg(ctx, async (tx) => ({
            series: await tx
              .select({
                id: schema.activitySeries.id,
                status: schema.activitySeries.status,
                rule: schema.activitySeries.rule,
                start: schema.activitySeries.startsAtWall,
                template: schema.activitySeries.template,
              })
              .from(schema.activitySeries)
              .where(eq(schema.activitySeries.organizationId, ctx.orgId))
              .orderBy(schema.activitySeries.id),
            rows: await tx
              .select({
                series: schema.activityOccurrences.seriesId,
                record: schema.activityOccurrences.recordId,
                wall: schema.activityOccurrences.occursAtWall,
              })
              .from(schema.activityOccurrences)
              .where(eq(schema.activityOccurrences.organizationId, ctx.orgId))
              .orderBy(schema.activityOccurrences.recordId),
          }));
          const records = (await titled("Tasks", "Write offer"))
            .map(({ id, fields }) => ({
              ...{ id, rule: fields.Recurring_Activity, day: fields.Due_Date },
              ...{ priority: fields.Priority, text: fields.Description },
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
          return { ...stored, records };
        };
        type Seen = Awaited<ReturnType<typeof look>>;
        const active = ({ series }: Seen) =>
          series.filter(({ status }) => status === "active").map(({ id }) => id);
        const closed = new Set<string>();
        const agree = (now: Seen) => {
          for (const { id, status } of now.series) {
            if (status !== "active") closed.add(id);
            else expect(closed.has(id)).toBe(false);
          }
          const seriesOf = new Map(now.rows.map((row) => [row.record, row.series]));
          const byId = new Map(now.series.map((series) => [series.id, series]));
          for (const { id, rule, day } of now.records) {
            const text = (rule as { RRULE?: string } | null)?.RRULE?.replace(/^RRULE:/, "") ?? null;
            const series = byId.get(seriesOf.get(id) ?? "");
            if (series) expect(series.rule).toBe(text);
            else expect(text && day).toBeFalsy();
          }
        };
        let before = await look();
        let refusals = 0;
        let done = 0;
        for (let step = 0; step < 90; step++) {
          const drawn = random(10);
          const limited = random(2) === 0;
          // The routes ask for the right to make or delete tasks before these calls.
          const work = limited && [3, 7, 8].includes(drawn) ? 4 : drawn;
          if (work < 3) {
            // Late or repeated work, by nobody in particular.
            const event = told.length ? one(told) : undefined;
            if (work === 0 && event) await plain.afterWrite(event);
            else if (work === 1) await reconcileActivities(deps, ctx.orgId);
            else at(new Date(now.getTime() + random(20) * 3_600_000).toISOString());
            if (random(2)) await run();
            const after = await look();
            agree(after);
            const running = new Set(active(before));
            const known = new Set(before.records.map(({ id }) => id));
            const seriesOf = new Map(after.rows.map((row) => [row.record, row.series]));
            for (const { id } of after.records)
              if (!known.has(id)) expect(running).toContain(seriesOf.get(id));
            expect(after.records.length).toBeGreaterThanOrEqual(before.records.length);
            expect(active(after).filter((id) => !running.has(id))).toEqual([]);
            before = after;
            continue;
          }
          const own = (limited ? editor : full).records;
          if (limited && !before.records.length) continue;
          const id = before.records.length ? one(before.records).id : "";
          fails = random(5) === 0;
          const change: Record<string, FieldValue> = {
            ...(random(2) ? { Recurring_Activity: one(rules) } : {}),
            ...(random(2) ? { Due_Date: one(dates) } : {}),
            Description: `Step ${step}`,
          };
          const act =
            work === 3 || !id
              ? () =>
                  own.create("Tasks", {
                    ...{ Subject: "Write offer", Owner: ctx.userId, Due_Date: "2026-12-10" },
                    ...change,
                  })
              : work < 7
                ? () => own.update("Tasks", id, change)
                : work === 7
                  ? () => own.delete("Tasks", [id])
                  : work === 8
                    ? () => deleteFromHere(deps, ctx.orgId, own, "Tasks", id)
                    : () =>
                        own.atomically?.(async () => {
                          await own.update("Tasks", id, { Description: `Step ${step}` });
                          await applyToUpcoming(deps, ctx.orgId, own, "Tasks", id, ["Description"]);
                        });
          let refused = false;
          try {
            await act();
            done++;
          } catch (error) {
            refused = true;
            refusals++;
            const { code, message } = error as { code?: string; message: string };
            expect(
              ["permission_denied", "forbidden", "not_found"].includes(code ?? "") ||
                message === "no approval request",
              message,
            ).toBe(true);
          }
          fails = false;
          const after = await look();
          if (refused) expect(after).toEqual(before);
          if (limited) {
            expect(after.records.map((record) => record.id)).toEqual(
              before.records.map((record) => record.id),
            );
            expect(active(after).filter((id) => !active(before).includes(id))).toEqual([]);
          }
          agree(after);
          before = after;
        }
        expect(done).toBeGreaterThan(10);
        expect(refusals).toBeGreaterThan(10);
      },
      120_000,
    );
  });
});
