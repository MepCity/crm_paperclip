import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listMembers, withOrg } from "@crm/core";
import {
  cloneProfile,
  listProfiles,
  putFieldPermissions,
  putModuleDefaults,
  removeTeamMember,
  setTeamMembers,
  updateProfile,
} from "@crm/core/access";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import {
  createDocumentMergeService,
  type DocumentMerge,
  MERGE_INLINE_RECORDS,
  type MergeSource,
} from "@crm/core/document-merges";
import { DEFAULT_PAGE, type TemplateDefinition } from "@crm/core/inventory-templates/model";
import { writePdf } from "@crm/core/inventory-templates/pdf";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { type HandlerContext, type Job, JobExecutionError, PostgresJobQueue } from "@crm/core/jobs";
import { mergeToken } from "@crm/core/mail/merge";
import { getNotificationService } from "@crm/core/notifications";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";
import { jobCatalog } from "@/server/automation/queue";
import { runAppJobs } from "@/server/automation/testing";
import { documentMerges } from "./service";

const folder = vi.hoisted(() => {
  const name = `${process.env.TMPDIR ?? "/tmp"}/crm-merge-files-${process.pid}-${Date.now()}`;
  process.env.MEP_ATTACHMENTS_DIR = `${name}/attachments`;
  process.env.MEP_EXPORTS_DIR = `${name}/exports`;
  return name;
});
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../../app/crm/v2.2");

let org: Awaited<ReturnType<typeof createTestOrganization>>;
let account: string;
let ada: string;
let secondAda: string;
let hidden: string;
let templateId: string;
let ownerEmail: string;

const letter = (html: string): TemplateDefinition => ({
  kind: "html",
  page: DEFAULT_PAGE,
  numbers: false,
  html,
});
const LETTER = [
  mergeToken("Contacts", "Last_Name"),
  mergeToken("Contacts", "Phone"),
  mergeToken("Contacts__Account_Name", "Account_Name"),
  mergeToken("Contacts__Account_Name", "Phone"),
  mergeToken("Contacts__Owner", "Email"),
].join("|");

async function call(
  method: string,
  route: string,
  {
    as = org.admin.headers,
    params = {} as Record<string, string>,
    json = undefined as unknown,
    query = "",
  } = {},
) {
  const handlers = await import(/* @vite-ignore */ path.join(APP, route, "route.ts"));
  const headers = new Headers(as);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  headers.set("Origin", origin);
  const response: Response = await handlers[method](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method,
      headers,
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    }),
    { params: Promise.resolve(params) },
  );
  const isJson = response.headers.get("Content-Type")?.includes("json");
  return {
    status: response.status,
    headers: response.headers,
    // biome-ignore lint/suspicious/noExplicitAny: answers of many routes.
    body: (isJson ? await response.json() : Buffer.from(await response.arrayBuffer())) as any,
  };
}
const TEMPLATES = "settings/inventory_templates";
const start = (recordIds: string[], more: object = {}, as?: Headers) =>
  call("POST", "document_merges", {
    json: { module: "Contacts", templateId, recordIds, ...more },
    ...(as ? { as } : {}),
  });
const fileOf = (id: string, as?: Headers) =>
  call("GET", "document_merges/[mergeId]/file", {
    params: { mergeId: id },
    ...(as ? { as } : {}),
  });
const textOf = (document: PrintDocument) =>
  document.body.map((block) => (block.type === "text" ? block.html : "")).join("");
const preview = async (recordId: string, as?: Headers) =>
  call("POST", "document_merges/preview", {
    json: { module: "Contacts", templateId, recordId },
    ...(as ? { as } : {}),
  });
const pagesOf = (file: Buffer) => file.toString("latin1").match(/\/Type \/Page\n/g)?.length;
const attachmentsOf = async (id: string) =>
  (
    await getRecordService(org.ctx).list("Attachments", {
      viewId: "all-attachments",
      page: 1,
      perPage: 100,
      filters: {
        field: "Parent_Id",
        comparator: "equal",
        value: { module: "Contacts", id },
      },
    })
  ).records.map(({ fields }) => fields.File_Name);

type Permissions = Awaited<ReturnType<typeof cloneProfile>>["permissions"];
async function person(change: (permissions: Permissions) => void, hiddenField?: string) {
  const standard = (await listProfiles(org.ctx)).find((profile) => profile.kind === "standard");
  const { id, permissions } = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id ?? "",
    name: `P ${crypto.randomUUID().slice(0, 8)}`,
  });
  change(permissions);
  await updateProfile(org.ctx, { profileId: id, permissions });
  if (hiddenField)
    await putFieldPermissions(org.ctx, {
      module: "Contacts",
      profileId: id,
      fields: [{ field: hiddenField, access: "hidden" }],
    });
  return addAccessTestMember(org.ctx, { profile: id });
}
const runJobs = (service = documentMerges) => runAppJobs(org.ctx, { replace: [service.handler()] });

beforeAll(async () => {
  org = await createTestOrganization();
  ownerEmail =
    (await listMembers(org.ctx)).find(({ userId }) => userId === org.ctx.userId)?.email ?? "";
  await putModuleDefaults(org.ctx, {
    defaults: [
      { module: "Contacts", level: "public_read" },
      { module: "Accounts", level: "private" },
    ],
  });
  const records = getRecordService(org.ctx);
  account = (await records.create("Accounts", { Account_Name: "Öz & Kardeşler", Phone: "0312 1" }))
    .id;
  const contact = async (Last_Name: string, Phone: string) =>
    (
      await records.create("Contacts", {
        Last_Name,
        Phone,
        Account_Name: { module: "Accounts", id: account },
      })
    ).id;
  ada = await contact("Işık", "0555 1");
  secondAda = await contact("Işık", "0555 2");
  hidden = await contact("Yok", "0555 3");
  await records.delete("Contacts", [hidden]);
  const made = await call("POST", TEMPLATES, {
    json: { use: "merge", module: "Contacts", name: "Davet", definition: letter(LETTER) },
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  templateId = made.body.data.id;
  const shared = await call("PUT", `${TEMPLATES}/[templateId]/sharing`, {
    params: { templateId },
    json: { visibility: "public" },
  });
  expect(shared.status).toBe(200);
}, 120_000);
afterAll(() => rm(folder, { recursive: true, force: true }));

describe("templates of mail merge", () => {
  it("are listed apart from those of quotes, orders and invoices, and so are their folders", async () => {
    const folderBody = { name: "Mektuplar" };
    expect((await call("POST", `${TEMPLATES}/folders`, { json: folderBody })).status).toBe(200);
    const own = await call("POST", `${TEMPLATES}/folders`, {
      json: { ...folderBody, use: "merge" },
    });
    expect(own.status).toBe(200);
    const merge = (await call("GET", TEMPLATES, { query: "?use=merge" })).body;
    expect(merge.data).toMatchObject([{ id: templateId, use: "merge", module: "Contacts" }]);
    expect(merge.folders).toMatchObject([{ id: own.body.data.id }]);
    const documents = (await call("GET", TEMPLATES)).body;
    expect(documents.data.map(({ use }: { use: string }) => use)).toEqual(
      Array(4).fill("document"),
    );
    expect(documents.folders).toHaveLength(1);
    const moved = await call("PATCH", `${TEMPLATES}/[templateId]`, {
      params: { templateId },
      json: { folderId: documents.folders[0].id },
    });
    expect(moved.status).toBe(400);
    const others = await call("GET", TEMPLATES, { query: "?use=merge&module=Leads" });
    expect(others.body.data).toEqual([]);
  });

  it("belong to modules with mail merge and are no default of a document", async () => {
    const tasks = await call("POST", TEMPLATES, {
      json: { use: "merge", module: "Tasks", name: "x", definition: letter("<p>x</p>") },
    });
    expect(tasks.status).toBe(400);
    const contacts = await call("POST", TEMPLATES, {
      json: { module: "Contacts", name: "x", definition: letter("<p>x</p>") },
    });
    expect(contacts.status).toBe(400);
    const quote = await call("POST", TEMPLATES, {
      json: { use: "merge", module: "Quotes", name: "Ek", definition: letter("<p>x</p>") },
    });
    const params = { templateId: quote.body.data.id as string };
    await call("PUT", `${TEMPLATES}/[templateId]/sharing`, {
      params,
      json: { visibility: "public" },
    });
    expect((await call("PUT", `${TEMPLATES}/[templateId]/default`, { params })).status).toBe(404);
    const product = await getRecordService(org.ctx).create("Products", { Product_Name: "Vana" });
    const record = await getRecordService(org.ctx).create("Quotes", {
      Subject: "Q",
      Account_Name: { module: "Accounts", id: account },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 10 },
      ],
    });
    const printed = await call("GET", `${TEMPLATES}/print`, {
      query: `?module=Quotes&record=${record.id}&template=${params.templateId}`,
    });
    expect(printed.status).toBe(404);
    expect((await call("DELETE", `${TEMPLATES}/[templateId]`, { params })).status).toBe(200);
  });

  it("offer the fields of linked records and of the owner", async () => {
    const { body } = await call("GET", `${TEMPLATES}/fields`, {
      query: "?use=merge&module=Contacts",
    });
    expect(body.data).toContainEqual({
      module: "Contacts__Account_Name",
      name: "Phone",
      label: "Phone",
      link: { field: "Account_Name", label: "Account Name", module: "Accounts" },
    });
    expect(body.data).toContainEqual(
      expect.objectContaining({ module: "Contacts__Owner", name: "Email" }),
    );
    expect(body.data.some(({ module }: { module: string }) => module === "Products")).toBe(false);
  });

  it("read the fields of a product as such, although product lines have the same name", async () => {
    const product = await getRecordService(org.ctx).create("Products", { Product_Name: "Boru" });
    const { body } = await call("POST", `${TEMPLATES}/preview`, {
      json: {
        use: "merge",
        module: "Products",
        definition: letter(`<p>${mergeToken("Products", "Product_Name")}</p>`),
        recordId: product.id,
      },
    });
    expect(textOf(body.data.document)).toBe("<p>Boru</p>");
  });
});

describe("what a letter says", () => {
  it("groups a plain decimal formula in a mail merge document", async () => {
    await addTestFields(org.ctx, "Contacts", [
      {
        ...fieldBase,
        readOnly: true,
        massUpdate: false,
        apiName: "Calculated_Decimal",
        label: "Calculated decimal",
        dataType: "double",
        formula: { expression: "125000", blank: "zero" },
      },
    ]);
    const made = await call("POST", TEMPLATES, {
      json: {
        use: "merge",
        module: "Contacts",
        name: "Calculated value",
        definition: letter(`<p>${mergeToken("Contacts", "Calculated_Decimal")}</p>`),
      },
    });
    expect(made.status).toBe(200);
    const previewed = await call("POST", "document_merges/preview", {
      json: { module: "Contacts", templateId: made.body.data.id, recordId: ada },
    });
    expect(previewed.status).toBe(200);
    expect(textOf(previewed.body.data)).toMatch(/^<p>125[,. '  ]000<\/p>$/);
  });

  it("is the record, its account and its owner", async () => {
    const { body } = await preview(ada);
    expect(textOf(body.data)).toBe(`Işık|0555 1|Öz &amp; Kardeşler|0312 1|${ownerEmail}`);
  });

  it("leaves out hidden fields and linked records the person cannot open", async () => {
    const reader = await person(() => {}, "Phone");
    const { body } = await preview(ada, reader.headers);
    expect(textOf(body.data)).toBe(`Işık||||${ownerEmail}`);
  });
});

describe("a merge", () => {
  it("of one record is done at once and belongs to the person who started it", async () => {
    const { status, body } = await start([ada]);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ status: "ready", total: 1, done: 1, skipped: 0 });
    expect(body.data.fileName).toBe("Contact - Işık.pdf");
    const file = await fileOf(body.data.id);
    expect(file.headers.get("Content-Type")).toBe("application/pdf");
    expect(file.headers.get("Content-Disposition")).toContain("attachment");
    expect(pagesOf(file.body)).toBe(1);
    const other = await person(() => {});
    expect((await fileOf(body.data.id, other.headers)).status).toBe(404);
    const { data } = (await call("GET", TEMPLATES, { query: "?use=merge" })).body;
    expect(data.find(({ id }: { id: string }) => id === templateId)).toMatchObject({
      lastUsedAt: expect.any(String),
    });
  });

  it("puts every record into one file, or into an archive with names of their own", async () => {
    const one = (await start([ada, secondAda, hidden])).body.data as DocumentMerge;
    expect(one).toMatchObject({ status: "ready", done: 3, skipped: 1, fileName: "Davet.pdf" });
    expect(pagesOf((await fileOf(one.id)).body)).toBe(2);
    const each = (await start([ada, secondAda], { output: "zip", attach: true })).body.data;
    expect(each).toMatchObject({ status: "ready", attached: 2, fileName: "Davet.zip" });
    const names = (await fileOf(each.id)).body.toString("utf8") as string;
    expect(names).toContain("Contact - Işık.pdf");
    expect(names).toContain("Contact - Işık (2).pdf");
    expect(await attachmentsOf(ada)).toEqual(["Contact - Işık.pdf"]);
    expect(await attachmentsOf(secondAda)).toEqual(["Contact - Işık.pdf"]);
  });

  it("says so when no record is left", async () => {
    const { body } = await start([hidden]);
    expect(body.data).toMatchObject({ status: "failed", problem: "empty", skipped: 1 });
    expect((await fileOf(body.data.id)).status).toBe(404);
    expect((await preview(hidden)).status).toBe(404);
  });

  it("needs Print View, Export for several records and the right to attach", async () => {
    const without = <T extends string>(list: T[]) => list.filter((name) => name !== "Contacts");
    const noPrint = await person((permissions) => {
      permissions.tools.printView = without(permissions.tools.printView);
    });
    expect((await start([ada], {}, noPrint.headers)).status).toBe(403);
    expect((await preview(ada, noPrint.headers)).status).toBe(403);
    const limited = await person((permissions) => {
      permissions.exportModules = without(permissions.exportModules);
      permissions.features.attachments.create = false;
    });
    expect((await start([ada], {}, limited.headers)).status).toBe(200);
    expect((await start([ada, secondAda], {}, limited.headers)).status).toBe(403);
    expect((await start([ada], { attach: true }, limited.headers)).status).toBe(403);
  });

  it("knows only the templates that are shared with the person", async () => {
    const made = await call("POST", TEMPLATES, {
      json: { use: "merge", module: "Contacts", name: "Özel", definition: letter("<p>x</p>") },
    });
    const other = await person(() => {});
    const own = { templateId: made.body.data.id };
    expect((await start([ada], own)).status).toBe(200);
    expect((await start([ada], own, other.headers)).status).toBe(404);
    // Nor one of another module.
    expect((await start([account], { module: "Accounts" })).status).toBe(404);
  });

  it("of many records goes on in the background and rings the bell", async () => {
    const records = getRecordService(org.ctx);
    const ids: string[] = [];
    for (let at = 0; at <= MERGE_INLINE_RECORDS; at += 1)
      ids.push((await records.create("Contacts", { Last_Name: `Kişi ${at}` })).id);
    const { data } = (await start(ids)).body;
    expect(data).toMatchObject({ status: "queued", done: 0, total: ids.length });
    expect((await fileOf(data.id)).status).toBe(404);
    await runJobs();
    const done = await call("GET", "document_merges/[mergeId]", { params: { mergeId: data.id } });
    expect(done.body.data).toMatchObject({ status: "ready", done: ids.length });
    expect(pagesOf((await fileOf(data.id)).body)).toBe(ids.length);
    const { items } = await getNotificationService().list(org.ctx, {});
    expect(items[0]).toMatchObject({
      kind: "document_merge",
      subject: { outcome: "ready", mergeId: data.id, title: "Davet.pdf" },
    });
  });
});

it("keeps masked fields and locked records out, as every export does", async () => {
  const {
    complianceSettings,
    healthSettings,
    saveComplianceSettings,
    saveHealthSettings,
    setStopped,
  } = await import("@crm/core/compliance");
  const { NO_HEALTH } = await import("@crm/core/compliance/model");
  await addTestFields(org.ctx, "Contacts", [
    { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
  ]);
  await getRecordService(org.ctx).update("Contacts", ada, { Pulse: 61_006 });
  const { revision: _, ...off } = NO_HEALTH;
  await saveHealthSettings(
    org.ctx,
    { ...off, enabled: true, export: true },
    (await healthSettings(org.ctx)).revision,
  );
  const definition = letter(`<p>[${mergeToken("Contacts", "Pulse")}]</p>`);
  const shown = await call("POST", `${TEMPLATES}/preview`, {
    json: { use: "merge", module: "Contacts", definition, recordId: ada },
  });
  expect(textOf(shown.body.data.document)).toBe("<p>[]</p>");
  const { revision, ...compliance } = await complianceSettings(org.ctx);
  await saveComplianceSettings(
    org.ctx,
    { ...compliance, enabled: true, modules: ["Contacts"] },
    revision,
  );
  await setStopped(org.ctx, "Contacts", secondAda, true);
  const { data, ...failure } = (await start([ada, secondAda])).body;
  expect(failure).toEqual({});
  expect(data).toMatchObject({ status: "ready", skipped: 1 });
  expect(pagesOf((await fileOf(data.id)).body)).toBe(1);
  expect((await preview(secondAda)).status).toBe(404);
});

describe("the runs of the service", () => {
  let root: string;
  const attached: string[] = [];
  let clock = new Date("2026-12-24T10:00:00Z");
  let onDocument: (id: string) => Promise<void> = async () => {};
  const service = (maxBytes?: number) =>
    createDocumentMergeService({
      jobQueue: new PostgresJobQueue(jobCatalog),
      root,
      now: () => clock,
      ...(maxBytes ? { maxBytes } : {}),
      source: async (): Promise<MergeSource> => ({
        name: "a/b",
        language: "tr",
        document: async (id) => {
          await onDocument(id);
          const page: PrintDocument = {
            ...{ title: id, language: "tr", page: DEFAULT_PAGE, headerOn: "all", footerOn: "all" },
            ...{ header: [], body: [], footer: [] },
          };
          return { name: id, bytes: await writePdf(page, new Map()) };
        },
        attach: async (id) => {
          attached.push(id);
        },
        used: async () => {},
      }),
    });
  const many = (count: number) => Array.from({ length: count }, (_, at) => `r${at}`);
  const input = (recordIds: string[]) => ({
    module: "Contacts",
    templateId: crypto.randomUUID(),
    recordIds,
    attach: true,
  });
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "crm-merges-"));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it("attach nothing twice when they begin again, and leave no half file", async () => {
    const merges = service();
    const { id } = await merges.start(org.ctx, input(many(12)));
    const failure = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onDocument = async (record) => {
      if (record === "r5")
        throw new JobExecutionError({ code: "database_unavailable", retryable: true });
    };
    await runJobs(merges);
    expect(attached).toHaveLength(5);
    expect(await readdir(path.join(root, org.ctx.orgId))).toEqual([]);
    // The worker asks before every record whether the run is still wanted; that changes nothing.
    onDocument = async (record) => {
      if (record !== "r8") return;
      const job = { payload: { mergeId: id } } as unknown as Job;
      const about = { organizationId: org.ctx.orgId, job } as HandlerContext;
      expect(await merges.handler().isCurrent(about)).toBe(true);
      expect(await merges.get(org.ctx, id)).toMatchObject({ status: "running", done: 8 });
    };
    await runAppJobs(org.ctx, { ahead: 600_000, replace: [merges.handler()] });
    failure.mockRestore();
    expect(await merges.get(org.ctx, id)).toMatchObject({
      ...{ status: "ready", attached: 12, fileName: "a b.pdf" },
    });
    expect(attached).toEqual(many(12));
    onDocument = async () => {};
  });

  it("stop at the largest size, and three at a time are enough for one person", async () => {
    const small = await service(100).start(org.ctx, input(["one"]));
    expect(small).toMatchObject({ status: "failed", problem: "too_large" });
    const merges = service();
    for (let at = 0; at < 3; at += 1) await merges.start(org.ctx, input(many(11)));
    await expect(merges.start(org.ctx, input(["one"]))).rejects.toMatchObject({
      messageKey: "mergesPending",
    });
    await runJobs(merges);
    expect((await merges.start(org.ctx, input(["one"]))).status).toBe("ready");
    await expect(merges.start(org.ctx, input(many(501)))).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("disappear with their files after a day, and when a person is erased", async () => {
    const merges = service();
    const files = () => readdir(path.join(root, org.ctx.orgId));
    const { id } = await merges.start(org.ctx, input(["one"]));
    await merges.clean(org.ctx.orgId);
    expect(await files()).toContain(`merge-${id}.pdf`);
    clock = new Date(clock.getTime() + 25 * 3_600_000);
    await expect(merges.get(org.ctx, id)).rejects.toMatchObject({ code: "not_found" });
    await merges.clean(org.ctx.orgId);
    expect(await files()).toEqual([]);

    const last = await merges.start(org.ctx, input(["one"]));
    const { erasePerson } = await import("@crm/core/compliance");
    const contact = await getRecordService(org.ctx).create("Contacts", {
      Last_Name: "Silinecek",
      Email: "silinecek@example.com",
    });
    await erasePerson(
      org.ctx,
      (await import("@/server/documents/service")).blobs,
      "Contacts",
      contact.id,
      {
        block: false,
        expected: 1,
      },
    );
    await expect(merges.get(org.ctx, last.id)).rejects.toMatchObject({ code: "not_found" });
    await merges.clean(org.ctx.orgId);
    expect(await files()).toEqual([]);
  });

  it("takes the letters of a team module away with the place in it", async () => {
    const { apiName: module } = await getMadeModules(org.ctx).createTeam({
      ...{ singular: "Leave", plural: "Leaves", teamspaceId: "default", folderId: null },
    });
    const mate = await person((permissions) => {
      permissions.admin.manageTemplates = true;
    });
    const template = { use: "merge", module, name: "Team letter", definition: letter(LETTER) };
    const create = () => call("POST", TEMPLATES, { json: template, as: mate.headers });
    expect((await create()).status).toBe(404);
    await setTeamMembers(org.ctx, module, [mate.ctx.userId], "manager");
    const { accessVersion: _old, ...now } = mate.ctx;
    const { id } = await getRecordService(now).create(module, { Name: "Secret" });
    const made = await create();
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const own = made.body.data.id;
    const started = await start([id], { module, templateId: own }, mate.headers);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const merge = started.body.data.id;
    await withOrg(org.ctx, (tx) =>
      getNotificationService().notify(tx, org.ctx.orgId, {
        ...{ recipients: [mate.ctx.userId], kind: "document_merge", actorUserId: null },
        subject: { outcome: "ready", mergeId: merge, mergeModule: module, title: "Secret.pdf" },
      }),
    );
    const reached = async () => {
      const told = await getNotificationService().list(now, { kind: "document_merge" });
      const listed = await call("GET", TEMPLATES, { query: "?use=merge", as: mate.headers });
      const get = { params: { templateId: own }, as: mate.headers };
      return [
        (await fileOf(merge, mate.headers)).status,
        (await call("GET", `${TEMPLATES}/[templateId]`, get)).status,
        JSON.stringify(listed.body).includes("Team letter"),
        told.items.length,
      ];
    };
    expect(await reached()).toEqual([200, 200, true, 1]);
    await removeTeamMember(org.ctx, module, mate.ctx.userId);
    expect(await reached()).toEqual([404, 404, false, 0]);
    expect((await start([id], { module, templateId: own }, mate.headers)).status).not.toBe(200);
  });
});
