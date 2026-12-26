import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OrgContext } from "@crm/core";
import { saveApiUsageNotices } from "@crm/core/api-usage";
import { listAudit } from "@crm/core/audit-log";
import { addTestFields, everyField } from "@crm/core/customization/test-fields";
import { createBackupService, readStorage } from "@crm/core/data-admin";
import { type JobHandler, PostgresJobQueue } from "@crm/core/jobs";
import { getNotificationService } from "@crm/core/notifications";
import type { RecordFile } from "@crm/core/records";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST as attach } from "@/app/crm/v2.2/[module]/[recordId]/Attachments/route";
import { POST as upload } from "@/app/crm/v2.2/[module]/actions/upload_file/route";
import { GET } from "@/app/crm/v9/settings/data-backup/[backupId]/[part]/route";
import { getCanvas } from "@/lib/canvas";
import { getRecordService } from "@/lib/records";
import { jobCatalog } from "@/server/automation/queue";
import { runAppJobs } from "@/server/automation/testing";
import { backupSource, backups } from "./backups";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\n";
type Org = Awaited<ReturnType<typeof createTestOrganization>>;

// The upload routes choose their folder when they are loaded.
const attachments = vi.hoisted(() => {
  const name = `${process.env.TMPDIR ?? "/tmp"}/crm-backup-files-${process.pid}-${Date.now()}`;
  process.env.MEP_ATTACHMENTS_DIR = name;
  return name;
});
let db: Database;
let folder: string;
let org: Org;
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
beforeEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = await mkdtemp(path.join(tmpdir(), "crm-backup-"));
  vi.stubEnv("MEP_BACKUPS_DIR", path.join(folder, "backups"));
  org = await createTestOrganization();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  vi.unstubAllEnvs();
  if (folder) await rm(folder, { recursive: true, force: true });
  await rm(attachments, { recursive: true, force: true });
  if (db) await closeDb(db);
});

const run = (ctx: OrgContext, handler: JobHandler = backups.handler()) =>
  runAppJobs(ctx, { replace: [handler] });
const headersOf = (as: { headers: Headers }, slug: string) => {
  const headers = new Headers(as.headers);
  headers.set("X-CRM-ORG", slug);
  headers.set("Origin", origin);
  return headers;
};
const download = (as: { headers: Headers }, slug: string, id: string, part = 1) =>
  GET(new Request(`${origin}/x`, { headers: headersOf(as, slug) }), {
    params: Promise.resolve({ backupId: id, part: String(part) }),
  });

/** Unpacks an archive with another program and returns the text of its files. */
async function unpack(response: Response): Promise<Record<string, string>> {
  const file = path.join(folder, `${Math.random()}.zip`);
  await writeFile(file, new Uint8Array(await response.arrayBuffer()));
  const code = `import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
print(json.dumps({n: z.read(n).decode("utf-8-sig") for n in z.namelist()}))`;
  return JSON.parse(execFileSync("python3", ["-I", "-c", code, file], { encoding: "utf8" }));
}

it("packs every module and file, for administrators only", async () => {
  const { ctx, admin } = org;
  const service = await getRecordService(ctx);
  await addTestFields(ctx, "Leads", [...everyField.filter((field) => field.upload)]);
  const uploadField = everyField.find((field) => field.dataType === "fileupload")?.apiName ?? "";
  const headers = headersOf(admin, ctx.orgSlug);
  headers.set("X-File-Name", "field.pdf");
  const sent = await upload(
    new Request(`${origin}/crm/v2.2/Leads/actions/upload_file?field=${uploadField}`, {
      ...{ method: "POST", duplex: "half", body: new Blob([PDF]).stream(), headers },
    } as RequestInit),
    { params: Promise.resolve({ module: "Leads" }) },
  );
  const [fieldFile] = (await sent.json()).data as RecordFile[];
  const lead = await service.create("Leads", {
    Last_Name: "=cmd|'/c calc'!A1",
    Company: "Çınar, Ltd",
    [uploadField]: [fieldFile],
  } as never);
  await service.create("Notes", {
    Note_Content: "Remember",
    Parent_Id: { module: "Leads", id: lead.id },
  } as never);
  const body = new FormData();
  body.append("file", new File([PDF], "../..\\offer.pdf", { type: "application/pdf" }));
  const attached = await attach(
    new Request(`${origin}/x`, { method: "POST", headers: headersOf(admin, ctx.orgSlug), body }),
    { params: Promise.resolve({ module: "Leads", recordId: lead.id }) } as never,
  );
  expect(attached.status).toBeLessThan(300);

  // No list shows a converted lead by itself; the backup has to hold it all the same.
  const converted = await service.create("Leads", { Last_Name: "Gone", Company: "Conv" } as never);
  await service.convertLead(converted.id, { contact: { create: { Last_Name: "Gone" } } });

  const noticeSettings = { enabled: false, thresholds: [75, 95], recipients: [ctx.userId] };
  await saveApiUsageNotices(ctx, noticeSettings);
  const canvas = getCanvas();
  const title = "Backed up home";
  const design = await canvas.create(ctx, {
    place: { kind: "home", module: "Home", layoutId: null, listStyle: null },
    name: title,
    definition: { version: 1, page: { gap: 8, maxWidth: null }, root: [], nodes: {}, rules: [] },
  });
  const metadata = await service.getModuleProjection("Leads");
  const template = await canvas.create(ctx, {
    place: { kind: "templates", module: "Leads", layoutId: metadata.layoutId, listStyle: null },
    name: "Backed up template",
    definition: { version: 1, page: { gap: 8, maxWidth: null }, root: [], nodes: {}, rules: [] },
  });
  await canvas.associateTemplate(ctx, template, 1, [
    { module: "Leads", layoutId: metadata.layoutId },
  ]);
  const id = await backups.start(ctx);
  await expect(backups.start(ctx)).rejects.toMatchObject({ messageKey: "backupPending" });
  expect(await run(ctx)).toMatchObject({ done: 1, failures: [] });

  const overview = await backups.overview(ctx);
  expect(overview.backups[0]).toMatchObject({ id, status: "ready", fileCount: 2, missingFiles: 0 });
  expect(overview.backups[0]?.parts.map(({ kind }) => kind)).toEqual(["data", "files"]);

  const response = await download(admin, ctx.orgSlug, id);
  expect(response.headers.get("content-disposition")).toMatch(/CRM_Data_\d{4}-\d\d-\d\d_1\.zip/);
  const data = await unpack(response);
  expect(JSON.parse(data["Configuration/Canvas.json"] ?? "null")).toMatchObject({
    version: 1,
    designs: expect.arrayContaining([
      expect.objectContaining({
        design: expect.objectContaining({ id: design, kind: "home", name: title }),
      }),
      expect.objectContaining({
        design: expect.objectContaining({ id: template, kind: "templates" }),
        views: [expect.objectContaining({ module: "Leads", layout_id: metadata.layoutId })],
      }),
    ]),
  });
  expect(JSON.parse(data["Settings/ApiUsageNotifications.json"] ?? "null")).toEqual(noticeSettings);
  // A cell never starts a formula, and the comma stays inside its cell.
  expect(data["Data/Leads.csv"]).toContain("'=cmd|'/c calc'!A1");
  expect(data["Data/Leads.csv"]).toContain('"Çınar, Ltd"');
  expect(data["Data/Leads.csv"]).toContain(converted.id);
  expect(overview.backups[0]?.recordCount).toBe((await readStorage(ctx)).data.count);
  expect(data["Data/Notes.csv"]).toContain("Remember");
  expect(data["Data/Attachments.csv"]).toContain("offer.pdf");
  for (const module of ["Accounts", "Contacts", "Deals", "Contact_Roles", "Campaign_Members"])
    expect(data[`Data/${module}.csv`]).toBeDefined();
  // Nothing the server keeps for itself.
  const all = JSON.stringify(data);
  for (const secret of ["$storage_key", "$checksum", "$state", "password", "token"])
    expect(all.toLowerCase()).not.toContain(secret);

  const files = await unpack(await download(admin, ctx.orgSlug, id, 2));
  expect(Object.values(files)).toEqual([PDF, PDF]);
  for (const name of Object.keys(files)) {
    expect(name).not.toMatch(/\.\.\/|\\/);
    expect(data["Data/Files.csv"]).toContain(name);
  }

  expect(overview.log.map(({ event }) => event)).toEqual(["ready", "requested"]);
  expect((await backups.overview(ctx)).log[0]).toMatchObject({
    event: "downloaded",
    actorId: ctx.userId,
  });
  const audit = await listAudit(ctx, { entity: "setting:data_backup" });
  expect(audit.entries.map(({ action }) => action)).toContain("downloaded");
  const { items } = await getNotificationService().list(ctx, { kind: "data_backup" });
  expect(items.map(({ subject }) => subject)).toEqual([{ outcome: "ready" }]);

  // Neither a member, nor a stranger, nor an administrator of another organization.
  const member = await addAccessTestMember(ctx, { profile: "standard" });
  expect((await download(member, ctx.orgSlug, id)).status).toBe(403);
  await expect(backups.overview(member.ctx)).rejects.toMatchObject({ code: "permission_denied" });
  await expect(backups.start(member.ctx)).rejects.toMatchObject({ code: "permission_denied" });
  const other = await createTestOrganization();
  expect((await download(other.admin, other.ctx.orgSlug, id)).status).toBe(404);
  expect((await download(other.admin, ctx.orgSlug, id)).status).toBeGreaterThanOrEqual(403);
  expect((await download(admin, ctx.orgSlug, id, 9)).status).toBe(404);
  expect((await download(admin, ctx.orgSlug, "../../etc")).status).toBe(404);
});

it("starts again from nothing after a restart in the middle", async () => {
  const { ctx } = org;
  const id = await backups.start(ctx);
  const handler = backups.handler();
  // The process ends: the claimed job keeps its lease, and half an archive stays on the disk.
  const later = new PostgresJobQueue(jobCatalog, () => Date.now() + 60_000);
  const [job] = (
    await later.claim({ workerId: "dead", limit: 100, leaseMs: 2, maxRunningPerOrganization: 9 })
  ).filter((item) => item.organizationId === ctx.orgId);
  expect(job?.payload).toEqual({ backupId: id });
  const context = {
    organizationId: ctx.orgId,
    job,
    fence: { leaseToken: "half" },
    signal: new AbortController().signal,
    checkpoint: async () => {
      throw new Error("killed");
    },
  } as unknown as Parameters<JobHandler["run"]>[0];
  vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
  await expect(handler.run(context)).rejects.toThrow("killed");
  const own = path.join(folder, "backups", ctx.orgId);
  await writeFile(path.join(own, `${id}.leftover`), "half an archive");
  expect((await backups.overview(ctx)).backups[0]?.status).toBe("running");

  const after = new PostgresJobQueue(jobCatalog, () => Date.now() + 600_000);
  await after.recoverExpired(100);
  // The queue waits a little before the second try.
  await runAppJobs(ctx, { ahead: 1_200_000, replace: [handler] });
  expect((await backups.overview(ctx)).backups[0]?.status).toBe("ready");
  expect(await readdir(own)).toEqual([id]);
});

it("leaves the folder of a backup alone that begins while old ones are removed", async () => {
  const { ctx } = org;
  const home = path.join(folder, "backups", ctx.orgId);
  await mkdir(path.join(home, "old"), { recursive: true });
  const service = createBackupService({
    jobQueue: new PostgresJobQueue(jobCatalog),
    source: backupSource,
    // Asked in the middle of the work: another process starts its backup now.
    now: () => {
      mkdirSync(path.join(home, "new.draft"), { recursive: true });
      return new Date();
    },
  });
  await service.clean(ctx.orgId);
  expect(await readdir(home)).toEqual(["new.draft"]);
});

it("runs on its schedule, one at a time, and removes old archives", async () => {
  const { ctx, admin } = org;
  let clock = new Date("2026-12-23T10:00:00Z");
  const service = createBackupService({
    jobQueue: new PostgresJobQueue(jobCatalog),
    now: () => clock,
    source: backupSource,
  });
  await service.schedule(ctx, {
    frequency: "weekly",
    weekday: 4,
    monthDay: null,
    monthWeek: null,
  });
  expect((await service.overview(ctx)).schedule?.nextRunAt).toBe("2026-12-23T23:00:00.000Z");
  await service.runDue(ctx.orgId);
  expect((await service.overview(ctx)).backups).toEqual([]);

  clock = new Date("2026-12-23T23:00:30Z");
  await service.runDue(ctx.orgId);
  await service.runDue(ctx.orgId);
  let state = await service.overview(ctx);
  expect(state.backups).toMatchObject([{ origin: "schedule", status: "queued" }]);
  expect(state.schedule?.nextRunAt).toBe("2026-12-30T23:00:00.000Z");
  await run(ctx, service.handler());
  const id = state.backups[0]?.id ?? "";
  expect(await readdir(path.join(folder, "backups", ctx.orgId))).toEqual([id]);

  // A missed week is not made up for, and a run beside another one is skipped.
  clock = new Date("2026-12-30T23:30:00Z");
  await service.start(ctx);
  await service.runDue(ctx.orgId);
  state = await service.overview(ctx);
  expect(state.log[0]?.event).toBe("skipped");
  expect(state.backups).toHaveLength(2);
  // Seven days after it was ready the link ends, before the files are even gone.
  expect(state.backups[1]).toMatchObject({ id, status: "expired" });
  await expect(service.download(ctx, id, 1)).rejects.toMatchObject({ code: "not_found" });
  await service.clean(ctx.orgId);
  expect(await readdir(path.join(folder, "backups", ctx.orgId))).toEqual([]);

  expect(await service.stop(ctx)).toBe(true);
  expect(await service.stop(ctx)).toBe(false);
  expect((await service.overview(ctx)).schedule).toBeNull();
  expect((await download(admin, ctx.orgSlug, id)).status).toBe(404);
});

it("says so when a backup fails for good", async () => {
  const { ctx } = org;
  const service = createBackupService({
    jobQueue: new PostgresJobQueue(jobCatalog),
    source: async () => {
      throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    },
  });
  await service.start(ctx);
  vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
  const { failures } = await run(ctx, service.handler());
  expect(failures).toEqual([{ code: "permanent", retryable: false }]);
  const queue = new PostgresJobQueue(jobCatalog);
  for (const job of await queue.unsettledFailures(100))
    if (job.organizationId === ctx.orgId) await service.handler().onFailed?.(job);
  const state = await service.overview(ctx);
  expect(state.backups[0]?.status).toBe("failed");
  expect(state.log[0]?.event).toBe("failed");
  // The next one can start.
  await service.start(ctx);
});
