import { listMembers, type OrgContext, removeMember, requireOrgContext, withOrg } from "@crm/core";
import {
  cloneProfile,
  listProfiles,
  putFieldPermissions,
  putModuleDefaults,
  updateProfile,
} from "@crm/core/access";
import { addTestFields, fieldBase, retireTestField } from "@crm/core/customization/test-fields";
import { MACRO_RECORDS, type MacroAction } from "@crm/core/macros";
import { mergeToken } from "@crm/core/mail/merge";
import type { MailSendRequest } from "@crm/core/mail/outbox";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { NO_MASKING } from "@crm/core/masking/model";
import { MASS_MAIL_DAILY_LIMIT } from "@crm/core/mass-mail";
import { getNotificationService } from "@crm/core/notifications";
import type { RecordData, RecordInput } from "@crm/core/records";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createSandbox } from "@crm/core/sandbox";
import { addAccessTestMember, createTestOrganization, setTestMailSending } from "@crm/core/testing";
import { closeDb, createDb, type Database, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { getMadeModules } from "@/lib/made-modules";
import { shareRecord } from "@/lib/record-sharing";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { territories } from "@/lib/territories";
import { jobQueue } from "@/server/automation/queue";
import { runAppJobs } from "@/server/automation/testing";
import { optOut } from "@/server/mail/opt-out";
import { mailState } from "@/server/mail/state";
import { getTemplateStore } from "@/server/mail/templates";
import { massMails } from "@/server/mass-mail/service";
import {
  createMacro,
  getMacro,
  getMacroRun,
  listMacroRunRecords,
  listMacroRuns,
  listMacros,
  macroChoices,
  macros,
  removeMacro,
  startMacro,
  stopMacroRun,
  updateMacro,
} from "./service";
import { macroRunHandler } from "./worker";

/** What would have left the application. Nothing does. */
const { left } = vi.hoisted(() => ({ left: [] as MailSendRequest[] }));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: {
      send: async (request: MailSendRequest) => {
        left.push(request);
        return { status: "accepted", providerMessageId: `p-${request.idempotencyKey}` };
      },
    },
  },
}));
beforeEach(() => {
  // Nobody is written to outside production unless a fake stands in for the mail service.
  vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
  left.length = 0;
});

// Records in the database, as the application keeps them: territories are read from there.
let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
});

const work = (ctx: OrgContext) => runAppJobs(ctx);

const connect = async (ctx: OrgContext) => {
  await setTestMailSending(ctx);
  await mailState.repository.createMailbox({
    organizationId: ctx.orgId,
    id: `box-${ctx.userId}`,
    ownerUserId: ctx.userId,
    provider: "google",
    status: "connected",
    credentialRef: null,
    lastSyncAt: null,
    lastError: null,
  });
};
const template = async (ctx: OrgContext, text = "") =>
  (
    await getTemplateStore(ctx).create({
      module: "Leads",
      name: "Haber",
      subject: `Merhaba ${mergeToken("Leads", "Last_Name")}${text}`,
      bodyHtml: "<p>Haberler</p>",
      status: "active",
      folderId: null,
    })
  ).id;
const lead = async (ctx: OrgContext, name: string, more: RecordInput = {}) =>
  (await getRecordService(ctx).create("Leads", { Last_Name: name, Company: "Example", ...more }))
    .id;
const set = (field: string, value: MacroValue): MacroAction => ({
  kind: "field_update",
  field,
  value,
});
type MacroValue = Extract<MacroAction, { kind: "field_update" }>["value"];
const task = (subject: string, more: object = {}): MacroAction => ({
  kind: "create_task",
  subject,
  dueInDays: 1,
  priority: null,
  status: null,
  ownerId: null,
  description: "",
  ...more,
});
const make = async (ctx: OrgContext, actions: MacroAction[], more: object = {}) =>
  (await createMacro(ctx, "Leads", { name: "Takip", actions, ...more })).id;
const everybody = { visibility: "public" as const };
/** The tasks beside those of the sample data. */
async function tasksOf(ctx: OrgContext) {
  const tasks: RecordData["fields"][] = [];
  for (const record of await getRecordService(ctx).scan("Tasks"))
    if (record && !/^Task \d+$/.test(String(record.fields.Subject))) tasks.push(record.fields);
  return tasks;
}
const title = async (ctx: OrgContext, id: string) =>
  (await getRecordService(ctx).get("Leads", id)).fields.Designation ?? null;
/** Of each record the outcome of each action, by its reason where it has one. */
const outcomes = async (ctx: OrgContext, run: string) =>
  (await listMacroRunRecords(ctx, run, 0)).data.map(({ results }) =>
    results.map((result) => result?.reason ?? result?.state ?? "waiting"),
  );
async function run(ctx: OrgContext, id: string, ids: string[]) {
  const { id: runId } = await startMacro(ctx, id, { ids });
  expect((await work(ctx)).failures).toEqual([]);
  return runId;
}

type Permissions = Awaited<ReturnType<typeof cloneProfile>>["permissions"];
/** A member with a profile of their own; `now` reads their rights again, as a request does. */
async function person(ctx: OrgContext, change: (permissions: Permissions) => Permissions) {
  const standard = (await listProfiles(ctx)).find((profile) => profile.kind === "standard");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: standard?.id ?? "",
    name: `P ${crypto.randomUUID().slice(0, 8)}`,
  });
  const allow = (next: (permissions: Permissions) => Permissions) =>
    updateProfile(ctx, { profileId: profile.id, permissions: next(profile.permissions) });
  await allow(change);
  const member = await addAccessTestMember(ctx, { profile: profile.id });
  return {
    ...member,
    profileId: profile.id,
    allow,
    now: () => requireOrgContext(member.headers, ctx.orgSlug),
  };
}
const without = (permissions: Permissions): Permissions => ({
  ...permissions,
  modules: {
    ...permissions.modules,
    Tasks: { ...permissions.modules.Tasks, create: false },
  },
  tools: { ...permissions.tools, massUpdate: [] },
  email: { ...permissions.email, mass: [] },
});
const openLeads = (ctx: OrgContext, level: "public_read" | "public_read_write") =>
  putModuleDefaults(ctx, { defaults: [{ module: "Leads", level }] });

async function setup() {
  const { ctx } = await createTestOrganization();
  await connect(ctx);
  return { ctx, templateId: await template(ctx) };
}

describe("running a macro", () => {
  it("does every action on every record and says what was not done and why", async () => {
    const { ctx, templateId } = await setup();
    const id = await make(ctx, [
      task(`Ara: ${"$"}{Last_Name} (${"$"}{Designation})`, { priority: "High" }),
      set("Designation", "Ankara"),
      { kind: "email", templateId },
    ]);
    const ids = [
      await lead(ctx, "Bir", { Email: "bir@example.test" }),
      await lead(ctx, "Adressiz", { Designation: "Ankara" }),
      await lead(ctx, "Cikan", { Email: "cikan@example.test" }),
      "no-such-record",
    ];
    await optOut(ctx, "cikan@example.test", null);
    const runId = await run(ctx, id, ids);
    // E-mail, field updates and tasks, whatever the order they were given in.
    expect(await outcomes(ctx, runId)).toEqual([
      ["done", "done", "done"],
      ["no_address", "already_set", "done"],
      ["opted_out", "done", "done"],
      ["not_visible", "not_visible", "not_visible"],
    ]);
    expect(await getMacroRun(ctx, runId)).toMatchObject({
      status: "done",
      macroName: "Takip",
      counts: { total: 4, waiting: 0, done: 1, withProblems: 3 },
    });
    expect(left.map(({ message }) => [message.to[0]?.address, message.subject])).toEqual([
      ["bir@example.test", "Merhaba Bir"],
    ]);
    const owner = (await listMembers(ctx)).find(({ userId }) => userId === ctx.userId);
    if (!owner) throw new Error("Missing mailbox owner");
    expect(left[0]?.message.from).toEqual([{ address: owner.email, name: owner.name }]);
    // The task has the values the update left, and hangs on the record.
    const tasks = await tasksOf(ctx);
    expect(tasks.map(({ Subject }) => Subject).sort()).toEqual([
      "Ara: Adressiz (Ankara)",
      "Ara: Bir (Ankara)",
      "Ara: Cikan (Ankara)",
    ]);
    expect(tasks[0]).toMatchObject({ Priority: "High", Owner: ctx.userId });
    expect(tasks.map(({ Who_Id }) => (Who_Id as { id: string }).id).sort()).toEqual(
      ids.slice(0, 3).sort(),
    );
    // It counts as mass e-mail.
    expect(await massMails.left(ctx)).toBe(MASS_MAIL_DAILY_LIMIT - 1);
    // The timeline names the macro as the way the change was made.
    const history = await getRecordHistoryService(ctx).list("Leads", ids[0] ?? "", {
      perPage: 50,
      sources: ["macro"],
    });
    expect(history.events.map(({ kind }) => kind)).toContain("fields_updated");
  });

  it("writes once to an address that several records of the run have", async () => {
    const { ctx, templateId } = await setup();
    const id = await make(ctx, [{ kind: "email", templateId }, task("Bir")]);
    const ids = [
      await lead(ctx, "Bir", { Email: "ayni@example.test" }),
      await lead(ctx, "Iki", { Email: "AYNI@example.test" }),
    ];
    expect(await outcomes(ctx, await run(ctx, id, ids))).toEqual([
      ["done", "done"],
      ["same_address", "done"],
    ]);
    expect(left).toHaveLength(1);
    expect(await massMails.left(ctx)).toBe(MASS_MAIL_DAILY_LIMIT - 1);
    // Another run goes to the address again.
    expect((await outcomes(ctx, await run(ctx, id, ids)))[0]).toEqual(["done", "done"]);
  });

  it("goes on after a crash without doing anything twice", async () => {
    const { ctx, templateId } = await setup();
    const owner = await addAccessTestMember(ctx);
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE users SET ui_language = 'tr' WHERE id = ${owner.ctx.userId}`),
    );
    const id = await make(ctx, [
      { kind: "email", templateId },
      set("Designation", "Ankara"),
      task("Bir", { ownerId: owner.ctx.userId, notifyAssignee: true }),
      task("Iki"),
    ]);
    const ids: string[] = [];
    for (let at = 0; at < 4; at++)
      ids.push(await lead(ctx, `L${at}`, { Email: `l${at}@example.test` }));
    const { id: runId } = await startMacro(ctx, id, { ids });
    // Killed after the work on the second record, before its results were noted.
    const { settle } = macros;
    let settled = 0;
    const killed = vi.spyOn(macros, "settle").mockImplementation(async (...input) => {
      if (++settled === 2) throw new Error("killed");
      return settle(...input);
    });
    expect((await work(ctx)).failures).toHaveLength(1);
    killed.mockRestore();
    expect((await getMacroRun(ctx, runId)).counts).toMatchObject({ waiting: 3 });
    // Somebody corrects the second record before the run is taken up again.
    await getRecordService(ctx).update("Leads", ids[1] ?? "", { Designation: "Bursa" });
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE macro_runs SET created_at = now() - interval '1 hour'
        WHERE id::text = ${runId}`),
    );
    await macros.recover(ctx.orgId);
    await work(ctx);
    expect(await outcomes(ctx, runId)).toEqual(ids.map(() => ["done", "done", "done", "done"]));
    expect(left.map(({ message }) => message.to[0]?.address).sort()).toEqual(
      ids.map((_, at) => `l${at}@example.test`),
    );
    expect(await tasksOf(ctx)).toHaveLength(8);
    expect(await title(ctx, ids[1] ?? "")).toBe("Bursa");
    // Once more after the end: the run is over.
    await macros.recover(ctx.orgId);
    await work(ctx);
    expect(await tasksOf(ctx)).toHaveLength(8);
    const { items } = await getNotificationService().list(owner.ctx, { kind: "task_assigned" });
    expect(items).toHaveLength(4);
    expect(new Set(items.map(({ subject }) => subject.recordId)).size).toBe(4);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`
      SELECT m.subject, m.to_list FROM mail_outbox o
      JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
      WHERE o.organization_id = ${ctx.orgId} AND o.mailbox_id = 'system-notices'`),
    );
    expect(rows).toEqual(
      Array.from({ length: 4 }, () => ({
        subject: "Size bir görev atandı.",
        to_list: [{ address: owner.user.email }],
      })),
    );
  });

  it("counts the due date of a task in months, and sets its reminder", async () => {
    const { ctx } = await setup();
    const remind = { daysBefore: 1, time: "08:30", by: "POPUP" as const };
    const id = await make(ctx, [
      task("Aylik", { dueInDays: 1, dueUnit: "months", remind }),
      task("Tarihsiz", { dueInDays: null, remind }),
    ]);
    await run(ctx, id, [await lead(ctx, "Bir")]);
    const made = await tasksOf(ctx);
    const [monthly, undated] = ["Aylik", "Tarihsiz"].map((name) =>
      made.find(({ Subject }) => Subject === name),
    );
    const days = (Date.parse(String(monthly?.Due_Date)) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(26);
    expect(days).toBeLessThan(32);
    expect(monthly?.Remind_At).toEqual({
      ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=08:30",
    });
    // Without a due date there is no day to count back from.
    expect(undated?.Remind_At ?? null).toBeNull();
    expect((await getMacro(ctx, id)).steps[0]).toMatchObject({ dueUnit: "months", remind });
  });

  it("does the work once when two workers have it at the same time", async () => {
    const { ctx, templateId } = await setup();
    const id = await make(ctx, [
      { kind: "email", templateId },
      set("Designation", "Ankara"),
      task("Bir"),
    ]);
    const ids = [
      await lead(ctx, "Bir", { Email: "bir@example.test" }),
      await lead(ctx, "Iki", { Email: "iki@example.test" }),
    ];
    const { id: runId } = await startMacro(ctx, id, { ids });
    const jobs = (
      await jobQueue.claim({
        workerId: "both",
        limit: 100,
        leaseMs: 60_000,
        maxRunningPerOrganization: 10,
      })
    ).filter((job) => job.kind === "macro_run" && job.organizationId === ctx.orgId);
    expect(jobs).toHaveLength(1);
    await Promise.all(
      [...jobs, ...jobs].map((job) =>
        macroRunHandler().run({
          organizationId: ctx.orgId,
          job,
          fence: { organizationId: ctx.orgId, id: job.id, lockedBy: "", leaseToken: "" },
          signal: new AbortController().signal,
          checkpoint: async () => {},
        }),
      ),
    );
    await work(ctx);
    expect(left).toHaveLength(2);
    expect(await tasksOf(ctx)).toHaveLength(2);
    expect((await getMacroRun(ctx, runId)).status).toBe("done");
  });

  it("stops when asked, and keeps the actions it started with", async () => {
    const { ctx } = await setup();
    const id = await make(ctx, [set("Designation", "Ankara")]);
    const ids = [await lead(ctx, "Bir"), await lead(ctx, "Iki")];
    const { id: stopped } = await startMacro(ctx, id, { ids });
    expect(await stopMacroRun(ctx, stopped)).toMatchObject({
      status: "stopped",
      stopReason: "person",
    });
    await expect(stopMacroRun(ctx, stopped)).rejects.toMatchObject({ code: "conflict" });
    await work(ctx);
    expect(await title(ctx, ids[0] ?? "")).toBeNull();

    const { id: kept } = await startMacro(ctx, id, { ids });
    await removeMacro(ctx, id);
    await work(ctx);
    expect(await title(ctx, ids[1] ?? "")).toBe("Ankara");
    expect(await getMacroRun(ctx, kept)).toMatchObject({ status: "done", hasMacro: false });
  });

  it("does the other actions when one names something that is gone", async () => {
    const { ctx, templateId } = await setup();
    const left = await addAccessTestMember(ctx);
    await addTestFields(ctx, "Leads", [
      { ...fieldBase, apiName: "Gone", label: "Gone", dataType: "text" },
      { ...fieldBase, apiName: "Code", label: "Code", dataType: "text", unique: true },
    ]);
    const id = await make(ctx, [
      { kind: "email", templateId },
      set("Gone", "x"),
      set("Code", "one"),
      set("Designation", "Ankara"),
      task("Bir", { ownerId: left.ctx.userId }),
      task("Iki"),
    ]);
    await getTemplateStore(ctx).delete(templateId);
    await retireTestField(ctx, "Leads", "Gone");
    await removeMember(ctx, { userId: left.ctx.userId });
    const ids = [
      await lead(ctx, "Bir", { Email: "bir@example.test" }),
      await lead(ctx, "Iki", { Email: "iki@example.test" }),
    ];
    const runId = await run(ctx, id, ids);
    // The second record may not take the value of the first; its title is set all the same.
    expect(await outcomes(ctx, runId)).toEqual([
      ["template_gone", "field_gone", "done", "done", "owner_gone", "done"],
      ["template_gone", "field_gone", "refused", "done", "owner_gone", "done"],
    ]);
    expect(await title(ctx, ids[1] ?? "")).toBe("Ankara");
  });

  it("does not write to a locked record, and not more mails than the day allows", async () => {
    const { ctx, templateId } = await setup();
    const id = await make(ctx, [{ kind: "email", templateId }, set("Designation", "Ankara")]);
    const locked = await lead(ctx, "Kilitli", { Email: "kilitli@example.test" });
    const { locking } = getRecordService(ctx);
    await locking.configure("Leads", {
      manual: true,
      automatic: false,
      rules: [],
      exemptProfiles: [],
      restrictedActions: ["edit"],
      editableFields: [],
    });
    await locking.lock("Leads", locked, "Signed");
    const ids = [locked, await lead(ctx, "Iki", { Email: "iki@example.test" })];
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO mass_mail_days (organization_id, ends_at, used)
        VALUES (${ctx.orgId}, now() + interval '2 hours', ${MASS_MAIL_DAILY_LIMIT})`),
    );
    const runId = await run(ctx, id, ids);
    expect(await outcomes(ctx, runId)).toEqual([
      ["limit", "locked"],
      ["limit", "done"],
    ]);
    expect(left).toHaveLength(0);
  });

  it("says before a run and in its results that sending is closed, or the recipient not allowed", async () => {
    const { ctx, templateId } = await setup();
    const id = await make(ctx, [{ kind: "email", templateId }, task("Bir")]);
    const ids = [
      await lead(ctx, "Bir", { Email: "bir@example.test" }),
      await lead(ctx, "Iki", { Email: "iki@example.test" }),
    ];
    const { id: started } = await startMacro(ctx, id, { ids });
    await setTestMailSending(ctx, "closed");
    expect((await getMacro(ctx, id)).steps.map(({ problem }) => problem)).toEqual([
      "mail_sending_closed",
      null,
    ]);
    expect((await work(ctx)).failures).toEqual([]);
    expect(await outcomes(ctx, started)).toEqual([
      ["mail_sending_closed", "done"],
      ["mail_sending_closed", "done"],
    ]);
    await setTestMailSending(ctx, "test", "bir@example.test");
    expect(await outcomes(ctx, await run(ctx, id, ids))).toEqual([
      ["done", "done"],
      ["test_only", "done"],
    ]);
    expect(left).toHaveLength(1);
  });

  it("takes at most 500 records, and sends nothing without a mail account", async () => {
    const { ctx } = await createTestOrganization();
    await setTestMailSending(ctx);
    const id = await make(ctx, [{ kind: "email", templateId: await template(ctx) }, task("Bir")]);
    await expect(
      startMacro(ctx, id, { ids: Array.from({ length: MACRO_RECORDS + 1 }, (_, at) => `${at}`) }),
    ).rejects.toMatchObject({ code: "validation" });
    expect((await getMacro(ctx, id)).steps.map(({ problem }) => problem)).toEqual([
      "no_mailbox",
      null,
    ]);
    const runId = await run(ctx, id, [await lead(ctx, "Bir", { Email: "bir@example.test" })]);
    expect(await outcomes(ctx, runId)).toEqual([["no_mailbox", "done"]]);
  });

  it("writes in a sandbox but sends nothing there, and brings no macros along", async () => {
    const { ctx, admin } = await createTestOrganization();
    await make(ctx, [task("Bir")]);
    const { slug } = await createSandbox(ctx, {
      name: "Trial",
      description: "",
      address: "trial",
      kind: "configuration",
      pages: null,
      modules: [],
      recordLimit: 100,
      userIds: [ctx.userId],
    });
    const inside = await requireOrgContext(admin.headers, slug);
    expect((await listMacros(inside, "Leads")).data).toEqual([]);
    await connect(inside);
    const id = await make(inside, [
      { kind: "email", templateId: await template(inside) },
      set("Designation", "Ankara"),
    ]);
    const record = await lead(inside, "Bir", { Email: "bir@example.test" });
    const runId = await run(inside, id, [record]);
    expect(await outcomes(inside, runId)).toEqual([["sandbox", "done"]]);
    expect(left).toHaveLength(0);
  });
});

describe("who may make, see and delete a macro", () => {
  it("needs mass update, tasks and mass e-mail together to make one", async () => {
    const { ctx, templateId } = await setup();
    await getTemplateStore(ctx).setSharing(templateId, { visibility: "public", shares: [] });
    const cases: [string, (permissions: Permissions) => Permissions, boolean][] = [
      ["all", (p) => p, true],
      ["no mass update", (p) => ({ ...p, tools: { ...p.tools, massUpdate: [] } }), false],
      ["no mass e-mail", (p) => ({ ...p, email: { ...p.email, mass: [] } }), false],
      [
        "no tasks",
        (p) => ({
          ...p,
          modules: { ...p.modules, Tasks: { ...p.modules.Tasks, create: false } },
        }),
        false,
      ],
    ];
    for (const [name, change, may] of cases) {
      const member = await person(ctx, change);
      const context = await member.now();
      expect((await listMacros(context, "Leads")).canCreate, name).toBe(may);
      const created = createMacro(context, "Leads", { name: "Mine", actions: [task("Bir")] });
      if (may) await expect(created, name).resolves.toBeDefined();
      else await expect(created, name).rejects.toMatchObject({ code: "permission_denied" });
    }
  });

  it("refuses what the maker could not do, and more actions than allowed", async () => {
    const { ctx, templateId } = await setup();
    const member = await person(ctx, (p) => p);
    await putFieldPermissions(ctx, {
      profileId: member.profileId,
      module: "Leads",
      fields: [
        { field: "Designation", access: "hidden" },
        { field: "Phone", access: "read_only" },
      ],
    });
    const context = await member.now();
    const refused: MacroAction[][] = [
      [],
      [set("Designation", "Ankara")],
      [set("Phone", "1")],
      [set("Created_Time", "2026-01-01T00:00:00Z")],
      [set("Lead_Status", "no such choice")],
      [set("Last_Name", null)],
      // The template is private to somebody else.
      [{ kind: "email", templateId }],
      [task("Bir", { ownerId: crypto.randomUUID() })],
      [task("Bir", { priority: "no such choice" })],
      [task("1"), task("2"), task("3"), task("4")],
      [set("Fax", "1"), set("Fax", "2")],
    ];
    for (const actions of refused)
      await expect(
        createMacro(context, "Leads", { name: "No", actions }),
        JSON.stringify(actions),
      ).rejects.toMatchObject({ code: "validation" });
    expect((await macroChoices(context, "Leads")).fields.map(({ apiName }) => apiName)).not.toEqual(
      expect.arrayContaining(["Designation"]),
    );
    await expect(
      createMacro(ctx, "Accounts", { name: "No", actions: [task("1")] }),
    ).rejects.toMatchObject({ code: "not_found" });
    // A deal is written to through its contact, with a template of its own module.
    expect((await macroChoices(ctx, "Deals")).hasEmail).toBe(true);
    await expect(
      createMacro(ctx, "Deals", { name: "No", actions: [{ kind: "email", templateId }] }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("shows a macro to the people it is shared with, who may run but not change it", async () => {
    const { ctx } = await setup();
    const [reader, other] = [await addAccessTestMember(ctx), await addAccessTestMember(ctx)];
    const id = await make(ctx, [task("Bir")], {
      visibility: "shared",
      shares: [{ type: "user", id: reader.ctx.userId }],
    });
    const names = async (context: OrgContext) =>
      (await listMacros(context, "Leads")).data.map(({ name }) => name);
    expect(await names(reader.ctx)).toEqual(["Takip"]);
    expect(await names(other.ctx)).toEqual([]);
    for (const attempt of [
      () => getMacro(other.ctx, id),
      () => startMacro(other.ctx, id, { ids: ["1"] }),
      () => updateMacro(other.ctx, id, { name: "X", actions: [task("Bir")] }),
      () => removeMacro(other.ctx, id),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: "not_found" });
    expect(await getMacro(reader.ctx, id)).toMatchObject({
      isMine: false,
      canDelete: false,
      input: null,
    });
    for (const attempt of [
      () => updateMacro(reader.ctx, id, { name: "X", actions: [task("Bir")] }),
      () => removeMacro(reader.ctx, id),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: "permission_denied" });

    // A role reaches its members; taking the share away ends it.
    const { roles } = await macroChoices(ctx, "Leads");
    const manager = roles.find(({ name }) => name === "Manager")?.id ?? "";
    await updateMacro(ctx, id, {
      name: "Rol",
      actions: [task("Bir")],
      visibility: "shared",
      shares: [{ type: "role", id: manager }],
    });
    expect(await names(other.ctx)).toEqual(["Rol"]);
    expect((await getMacro(ctx, id)).input?.shares).toMatchObject([
      { type: "role", name: "Manager" },
    ]);
    await updateMacro(ctx, id, { name: "Rol", actions: [task("Bir")] });
    expect(await names(other.ctx)).toEqual([]);

    // An administrator finds a private macro only once its maker has left, and may delete it.
    const maker = await person(ctx, (p) => p);
    const private_ = await make(await maker.now(), [task("Bir")], { name: "Kimsesiz" });
    expect(await names(ctx)).toEqual(["Rol"]);
    await removeMember(ctx, { userId: maker.ctx.userId });
    expect(await names(ctx)).toEqual(["Kimsesiz", "Rol"]);
    await removeMacro(ctx, private_);
    const stranger = await createTestOrganization();
    await expect(getMacro(stranger.ctx, id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps a run and its results to the person who started it", async () => {
    const { ctx } = await setup();
    const member = await addAccessTestMember(ctx);
    const id = await make(ctx, [task("Bir")], everybody);
    const runId = await run(ctx, id, [await lead(ctx, "Bir")]);
    expect((await listMacroRuns(ctx, "Leads")).data).toHaveLength(1);
    expect((await listMacroRuns(member.ctx, "Leads")).data).toEqual([]);
    for (const attempt of [
      () => getMacroRun(member.ctx, runId),
      () => listMacroRunRecords(member.ctx, runId, 0),
      () => stopMacroRun(member.ctx, runId),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("what a macro of somebody else lends", () => {
  /** The runner may neither send mass e-mail, nor update many records, nor create tasks. */
  async function lent() {
    const { ctx, templateId } = await setup();
    const maker = await person(ctx, (p) => p);
    await getTemplateStore(ctx).setSharing(templateId, { visibility: "public", shares: [] });
    const own = await template(await maker.now(), " (ozel)");
    const id = await make(
      await maker.now(),
      [{ kind: "email", templateId: own }, set("Designation", "Ankara"), task("Bir")],
      everybody,
    );
    const runner = await person(ctx, without);
    await connect(runner.ctx);
    return { ctx, maker, runner, id };
  }

  it("the tools and the text of the template, while its maker has them", async () => {
    const { ctx, maker, runner, id } = await lent();
    const mine = await lead(await runner.now(), "Benim", { Email: "benim@example.test" });
    const first = await run(await runner.now(), id, [mine]);
    expect(await outcomes(runner.ctx, first)).toEqual([["done", "done", "done"]]);
    expect(left.map(({ message }) => [message.subject, message.from[0]?.address])).toEqual([
      ["Merhaba Benim (ozel)", runner.user.email],
    ]);
    // The maker loses the tools: nobody has them any more.
    await maker.allow(without);
    const second = await run(await runner.now(), id, [mine]);
    expect(await outcomes(runner.ctx, second)).toEqual([
      ["not_allowed", "not_allowed", "not_allowed"],
    ]);
    // The maker leaves; whoever has the tools may still use the macro, without the private text.
    await maker.allow((p) => p);
    await removeMember(ctx, { userId: maker.ctx.userId });
    const third = await run(await runner.now(), id, [mine]);
    expect(await outcomes(runner.ctx, third)).toEqual([
      ["not_allowed", "not_allowed", "not_allowed"],
    ]);
    const record = await lead(ctx, "Yonetici", { Email: "y@example.test" });
    const fourth = await run(ctx, id, [record]);
    expect(await outcomes(ctx, fourth)).toEqual([["template_gone", "done", "done"]]);
  });

  it("never records, fields or edit rights", async () => {
    const { ctx, runner, id } = await lent();
    const theirs = await lead(ctx, "Baskasinin", {
      Email: "baska@example.test",
      Designation: "Izmir",
    });
    const go = async () => outcomes(runner.ctx, await run(await runner.now(), id, [theirs]));
    // Not visible to the runner, though it is to the maker's administrator.
    expect(await go()).toEqual([["not_visible", "not_visible", "not_visible"]]);
    expect((await listMacroRunRecords(runner.ctx, await last(runner.ctx), 0)).data).toMatchObject([
      { record: null },
    ]);
    await openLeads(ctx, "public_read");
    expect((await go())[0]?.slice(0, 2)).toEqual(["done", "no_edit"]);
    expect(await title(ctx, theirs)).toBe("Izmir");
    await openLeads(ctx, "public_read_write");
    const { profileId } = runner;
    for (const access of ["read_only", "hidden"] as const) {
      await putFieldPermissions(ctx, {
        profileId,
        module: "Leads",
        fields: [{ field: "Designation", access }],
      });
      expect((await go())[0]?.[1], access).toBe("no_field");
    }
    expect(await title(ctx, theirs)).toBe("Izmir");
    // A field the runner does not see is not named to them, nor the value it would get.
    expect((await getMacro(await runner.now(), id)).steps[1]).toMatchObject({
      field: null,
      value: null,
      problem: "no_field",
    });
    await putFieldPermissions(ctx, { profileId, module: "Leads", fields: [] });
    expect((await go())[0]?.[1]).toBe("done");
    expect(await title(ctx, theirs)).toBe("Ankara");
  });

  it("no change to a record of the runner's own when their profile may only view the module", async () => {
    const { runner, id } = await lent();
    const mine = await lead(await runner.now(), "Benim", { Email: "benim@example.test" });
    await runner.allow((p) => ({
      ...p,
      modules: { ...p.modules, Leads: { ...p.modules.Leads, edit: false } },
    }));
    const now = await runner.now();
    expect((await getMacro(now, id)).steps.map(({ problem }) => problem)).toEqual([
      null,
      "no_edit",
      null,
    ]);
    expect(await outcomes(now, await run(now, id, [mine]))).toEqual([["done", "no_edit", "done"]]);
    expect(await title(now, mine)).toBeNull();
  });

  it("goes on when an update takes the record out of the runner's sight", async () => {
    const { ctx, runner, maker } = await lent();
    const service = territories(ctx);
    await service.start("scratch");
    await service.switchRules({ leadRules: true, dealRules: false });
    await service.save({
      name: "Izmir",
      description: "",
      parentId: null,
      managerId: null,
      memberIds: [runner.ctx.userId],
      permission: "read_write_delete",
      rules: {
        Accounts: null,
        Leads: { rows: [{ field: "Industry", comparator: "equal", value: ["ERP"] }], pattern: "1" },
        Deals: null,
      } as never,
    });
    const id = await make(
      await maker.now(),
      [set("Industry", null), set("Fax", "1"), task("Bir")],
      everybody,
    );
    const ids = [
      await lead(ctx, "A", { Industry: "ERP" }),
      await lead(ctx, "B", { Industry: "ERP" }),
    ];
    const now = await runner.now();
    const runId = await run(now, id, ids);
    expect(await outcomes(now, runId)).toEqual([
      ["done", "done", "not_visible"],
      ["done", "done", "not_visible"],
    ]);
    expect((await getMacroRun(now, runId)).status).toBe("done");
    expect(await tasksOf(ctx)).toEqual([]);
  });

  it("not the name of a record the runner cannot open", async () => {
    const { ctx, maker, runner } = await lent();
    await addTestFields(ctx, "Leads", [
      {
        ...fieldBase,
        apiName: "Yer",
        label: "Yer",
        dataType: "lookup",
        lookup: { module: "Accounts" },
      } as never,
    ]);
    const own = await maker.now();
    const account = await getRecordService(own).create("Accounts", { Account_Name: "Gizli Firma" });
    const id = await make(own, [set("Yer", { module: "Accounts", id: account.id })], everybody);
    expect((await getMacro(own, id)).steps[0]).toMatchObject({ value: "Gizli Firma" });
    const now = await runner.now();
    const review = await getMacro(now, id);
    expect(review.steps[0]).toMatchObject({ value: null, isValueHidden: true });
    expect(JSON.stringify(review)).not.toContain("Gizli Firma");
    const mine = await lead(now, "Benim");
    expect(await outcomes(now, await run(now, id, [mine]))).toEqual([["refused"]]);
  });

  it("works on made modules, and a team module stays closed to people outside it", async () => {
    const { ctx, runner } = await lent();
    const made = getMadeModules(ctx);
    const standard = (await listProfiles(ctx)).map(({ id }) => id);
    const { apiName } = await made.create({
      singular: "Site",
      plural: "Sites",
      profileIds: standard,
    });
    const { apiName: team } = await made.createTeam({
      ...{ singular: "Izin", plural: "Izinler", teamspaceId: "default", folderId: null },
    });
    // The next request of the administrator, who made the modules a moment ago.
    const { accessVersion: _, ...admin } = ctx;
    for (const module of [apiName, team]) {
      const { id } = await createMacro(admin, module, {
        name: "M",
        actions: [task(`Ara ${"$"}{Name}`)],
        visibility: "public",
      });
      const record = await getRecordService(admin).create(module, { Name: "Köprü" });
      const runId = await run(admin, id, [record.id]);
      expect(await outcomes(admin, runId)).toEqual([["done"]]);
      if (module === team)
        for (const attempt of [
          async () => listMacros(await runner.now(), team),
          async () => getMacro(await runner.now(), id),
          async () => startMacro(await runner.now(), id, { ids: [record.id] }),
          async () => listMacroRuns(await runner.now(), team),
        ])
          await expect(attempt()).rejects.toMatchObject({ code: "not_found" });
    }
    expect((await tasksOf(admin)).map(({ Subject }) => Subject)).toEqual([
      "Ara Köprü",
      "Ara Köprü",
    ]);
  });

  it("starts a workflow once for each changed record", async () => {
    const { ctx } = await setup();
    await getAutomationRules().saveWorkflow(ctx, {
      module: "Leads",
      name: "Rule",
      description: "",
      active: true,
      trigger: { kind: "record", on: "edit", repeat: true } as never,
      branches: [{ criteria: null, actions: [task("Kural") as never], scheduled: [] }],
    });
    const id = await make(ctx, [set("Designation", "Ankara"), set("Fax", "1")]);
    const ids = [await lead(ctx, "A"), await lead(ctx, "B")];
    await run(ctx, id, ids);
    await vi.waitFor(async () => expect(await tasksOf(ctx)).toHaveLength(2), { timeout: 15_000 });
    await run(ctx, id, ids);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    // Everything was there already: nothing changed, so nothing starts.
    expect(await tasksOf(ctx)).toHaveLength(2);
  });

  it("changes a record shared with the runner only when the share lets them write", async () => {
    const { ctx, runner, id } = await lent();
    const theirs = await lead(ctx, "Paylasilan", { Designation: "Izmir" });
    let revision: string | null = null;
    const share = async (level: "read" | "read_write") => {
      const member = { kind: "user" as const, id: runner.ctx.userId, level, related: false };
      const input = { type: "private" as const, revision, members: [member] };
      revision = (await shareRecord(ctx, "Leads", theirs, input, false)).share?.revision ?? null;
    };
    const go = async () => outcomes(runner.ctx, await run(await runner.now(), id, [theirs]));
    await share("read");
    expect((await go())[0]?.[1]).toBe("no_edit");
    expect(await title(ctx, theirs)).toBe("Izmir");
    await share("read_write");
    expect((await go())[0]?.[1]).toBe("done");
    expect(await title(ctx, theirs)).toBe("Ankara");
  });

  it("nothing that is behind a mask for the runner", async () => {
    const { ctx, maker } = await lent();
    const own = await maker.now();
    const phone = "+905417008919";
    const id = await make(
      own,
      [
        { kind: "email", templateId: await template(own, ` ${mergeToken("Leads", "Phone")}`) },
        set("Phone", "+905550001122"),
        task(`Ara: ${"$"}{Phone}`),
      ],
      everybody,
    );
    const runner = await person(ctx, without);
    await connect(runner.ctx);
    const { revision: _, ...off } = NO_MASKING;
    const Phone = { style: "last" as const, count: 7, profiles: [maker.profileId] };
    const Email = { style: "email_name" as const, count: null, profiles: [maker.profileId] };
    // A conversion copies them, so they are masked where they go as well.
    const fields = { Leads: { Phone, Email }, Contacts: { Phone, Email }, Accounts: { Phone } };
    await saveMaskingSettings(
      ctx,
      { ...off, enabled: true, fields },
      (await maskingSettings(ctx)).revision,
    );
    const mine = await lead(ctx, "Maskeli", {
      ...{ Phone: phone, Email: "gizli@example.test", Owner: runner.ctx.userId },
    });
    const now = await runner.now();
    const review = await getMacro(now, id);
    expect(review.steps[1]).toMatchObject({ field: null, value: null, problem: "no_field" });
    expect(JSON.stringify(review)).not.toContain("0001122");
    const runId = await run(now, id, [mine]);
    expect(await outcomes(now, runId)).toEqual([["no_address", "no_field", "done"]]);
    expect(left).toEqual([]);
    const [made] = (await tasksOf(ctx)).filter(({ Subject }) => String(Subject).startsWith("Ara"));
    expect(made?.Subject).toContain("*");
    expect(JSON.stringify(made)).not.toContain("7008919");
  });

  it("no module the runner may not open, also when that changes during the run", async () => {
    const { runner, id } = await lent();
    const mine = await lead(await runner.now(), "Benim");
    const { id: runId } = await startMacro(await runner.now(), id, { ids: [mine] });
    await runner.allow((p) => ({
      ...p,
      modules: {
        ...p.modules,
        Leads: { view: false, create: false, edit: false, delete: false },
      },
    }));
    await work(runner.ctx);
    const now = await runner.now();
    expect(await getMacroRun(now, runId)).toMatchObject({
      status: "stopped",
      stopReason: "module_closed",
    });
    await expect(listMacros(now, "Leads")).rejects.toMatchObject({ code: "not_found" });
    await expect(startMacro(now, id, { ids: [mine] })).rejects.toMatchObject({ code: "not_found" });
  });

  it("nothing to a runner who left before it started", async () => {
    const { ctx, runner, id } = await lent();
    const mine = await lead(await runner.now(), "Benim");
    const { id: runId } = await startMacro(await runner.now(), id, { ids: [mine] });
    await removeMember(ctx, { userId: runner.ctx.userId });
    await work(ctx);
    expect(await macros.getRun(ctx.orgId, runId)).toMatchObject({
      status: "stopped",
      stopReason: "not_a_member",
    });
    expect(await tasksOf(ctx)).toEqual([]);
  });
});
const last = async (ctx: OrgContext) => (await listMacroRuns(ctx, "Leads")).data[0]?.id ?? "";
