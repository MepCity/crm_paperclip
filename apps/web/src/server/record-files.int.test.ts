import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTransferService, listMembers, withOrg } from "@crm/core";
import { listProfiles, putFieldPermissions, putModuleDefaults } from "@crm/core/access";
import {
  LocalDiskBlobStore,
  openRecordFile,
  sweepRecordFiles,
  uploadedRecordFiles,
  uploadRecordFile,
} from "@crm/core/attachments";
import { setClientCodeEnabled } from "@crm/core/client-code";
import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { addTestFields, everyField, fieldBase } from "@crm/core/customization/test-fields";
import { MAX_FIELD_API_NAME, type RecordFile } from "@crm/core/records";
import { createFixtureRecycleBinService } from "@crm/core/records/fixture";
import { LastRead } from "@crm/core/records/last-read";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization, createTestUser } from "@crm/core/testing";
import { createPostgresTransferStore } from "@crm/core/transfer/storage";
import { newButton, newScreen, newSection } from "@crm/core/wizards";
import { closeDb, createDb, type Database, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  POST as ADD_ATTACHMENT,
  GET as LIST_ATTACHMENTS,
} from "@/app/crm/v2.2/[module]/[recordId]/Attachments/route";
import { GET } from "@/app/crm/v2.2/[module]/[recordId]/files/[fileId]/route";
import { POST } from "@/app/crm/v2.2/[module]/actions/upload_file/route";
import { GET as WIDGET_READS, POST as WIDGET_SENDS } from "@/app/crm/v2.2/client_code/files/route";
import { GET as GET_OF_DRAFT } from "@/app/crm/v2.2/wizards/drafts/[draftId]/files/[fileId]/route";
import { assertTransferPermission } from "@/lib/api/transfer-permission";
import { answerCall, getWidgets } from "@/lib/client-code";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { getWizards, saveWizardDraft, submitWizard } from "./wizards";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\n";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

let db: Database;
let dir: string;
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let member: Awaited<ReturnType<typeof addAccessTestMember>>;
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
  dir = await mkdtemp(path.join(tmpdir(), "record-files-"));
  vi.stubEnv("MEP_ATTACHMENTS_DIR", dir);
  org = await createTestOrganization();
  member = await addAccessTestMember(org.ctx, { profile: "standard" });
  await addTestFields(org.ctx, "Leads", [
    ...everyField.filter((field) => field.upload),
    {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
      ...{ apiName: "Costs", label: "Costs", dataType: "subform" },
      subform: {
        ...{ type: "standard", maxRows: 5, reorder: true },
        columns: [
          { apiName: "Receipt", label: "Receipt", dataType: "fileupload", upload: { maxFiles: 1 } },
        ],
      },
    },
  ]);
});
afterAll(async () => {
  installRecordPersistence(undefined);
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
  if (db) await closeDb(db);
});

type As = { headers: Headers };
const headersOf = (as: As) => {
  const headers = new Headers(as.headers);
  headers.set("X-CRM-ORG", org.ctx.orgSlug);
  headers.set("Origin", origin);
  return headers;
};
async function send(as: As, field: string, name: string, body: BodyInit, length?: number) {
  const headers = headersOf(as);
  headers.set("X-File-Name", encodeURIComponent(name));
  if (length) headers.set("Content-Length", String(length));
  const response = await POST(
    new Request(`${origin}/crm/v2.2/Leads/actions/upload_file?field=${field}`, {
      ...{ method: "POST", headers, body: new Blob([body as BlobPart]).stream(), duplex: "half" },
    } as RequestInit),
    { params: Promise.resolve({ module: "Leads" }) },
  );
  const answer = await response.json();
  return { status: response.status, body: answer, file: answer.data?.[0] as RecordFile };
}
const read = (as: As, recordId: string, fileId: string) =>
  GET(new Request(`${origin}/x`, { headers: headersOf(as) }), {
    params: Promise.resolve({ module: "Leads", recordId, fileId }),
  });
const lead = (more: object) => ({ Last_Name: "L", Company: "C", ...more }) as never;
it("stores a file and gives it out through the record that holds it", async () => {
  const { file } = await send(org.admin, "Papers", "Teklif “özel”.pdf", PDF);
  expect(file).toMatchObject({ name: "Teklif “özel”.pdf", type: "application/pdf", size: 27 });
  const receipt = (await send(org.admin, "Costs.Receipt", "taxi.pdf", PDF)).file;
  const records = getRecordService(org.ctx);
  const { id } = await records.create(
    "Leads",
    lead({ Papers: [{ id: file.id }], Costs: [{ Receipt: [{ id: receipt.id }] }] }),
  );
  for (const fileId of [file.id, receipt.id]) {
    const response = await read(org.admin, id, fileId);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment/);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.text()).toBe(PDF);
  }
  const other = await records.create("Leads", lead({}));
  expect((await read(org.admin, other.id, file.id)).status).toBe(404);
  // Another member cannot put a file into a record by its id.
  await expect(
    getRecordService(member.ctx).create("Leads", lead({ Papers: [{ id: file.id }] })),
  ).rejects.toMatchObject({ fieldErrors: { Papers: [expect.stringContaining("no longer")] } });
});

it("does not wait for the search for unused files, which reads all records", async () => {
  const blobs = new LocalDiskBlobStore(dir);
  const { file } = await send(org.admin, "Papers", "a.pdf", PDF);
  await getRecordService(org.ctx).create("Leads", lead({ Papers: [file] }));
  const row = file.id.slice("file-".length);
  const later = Date.now() + 2 * 60 * 60 * 1000;
  const now = vi.spyOn(Date, "now").mockReturnValue(later);
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  let isHeld = () => {};
  const holds = new Promise<void>((done) => {
    isHeld = done;
  });
  // The search wants to note that a record holds the file now, and cannot.
  const lock = withOrg(org.ctx, async (tx) => {
    await tx.execute(sql`select 1 from record_files where id = ${row} for update`);
    isHeld();
    await held;
  });
  await holds;
  try {
    const opened = openRecordFile(org.ctx, blobs, file.id).then((body) =>
      new Response(body).text(),
    );
    const late = new Promise((done) => setTimeout(done, 3_000, "late"));
    expect(await Promise.race([opened, late])).toBe(PDF);
  } finally {
    release();
    await lock;
    now.mockRestore();
  }
});

it("gives nothing away of a record or field that a member may not see", async () => {
  const { file } = await send(org.admin, "Papers", "secret.pdf", PDF);
  const { id } = await getRecordService(org.ctx).create(
    "Leads",
    lead({ Papers: [{ id: file.id }] }),
  );
  await putModuleDefaults(org.ctx, { defaults: [{ module: "Leads", level: "private" }] });
  expect((await read(member, id, file.id)).status).toBe(404);
  await putModuleDefaults(org.ctx, { defaults: [{ module: "Leads", level: "public_read" }] });
  expect((await read(member, id, file.id)).status).toBe(200);
  const standard = (await listProfiles(org.ctx)).find((profile) => profile.kind === "standard");
  await putFieldPermissions(org.ctx, {
    ...{ profileId: standard?.id ?? "", module: "Leads" },
    fields: [{ field: "Papers", access: "hidden" }],
  });
  expect((await read(member, id, file.id)).status).toBe(404);
  expect((await send(member, "Papers", "a.pdf", PDF)).status).toBe(400);
});

it("refuses what the attachment rules refuse", async () => {
  expect((await send(org.admin, "Photos", "a.png", PNG)).status).toBe(200);
  for (const [field, name, body, length] of [
    ["Photos", "a.pdf", PDF],
    ["Photos", "a.png", PDF],
    ["Papers", "a.exe", "MZ"],
    ["Papers", "a.html", "<script>"],
    ["Papers", "big.pdf", PDF, 20_000_001],
    ["Company", "a.pdf", PDF],
    ["Costs.Nope", "a.pdf", PDF],
  ] as const)
    expect((await send(org.admin, field, name, body, length)).status, `${field} ${name}`).toBe(400);
});

it("rejects two attachment files in a single authenticated request", async () => {
  const records = getRecordService(org.ctx, { automation: false });
  const { id } = await records.create("Leads", lead({}));
  const url = `${origin}/crm/v2.2/Leads/${id}/Attachments`;
  const headers = headersOf(org.admin);
  const params = { params: Promise.resolve({ module: "Leads", recordId: id }) };
  const body = new FormData();
  body.append("file", new File([PDF], "plan.pdf", { type: "application/pdf" }));
  body.append("file", new File([PDF], "brief.pdf", { type: "application/pdf" }));

  const response = await ADD_ATTACHMENT(
    new Request(url, { method: "POST", headers, body }),
    params,
  );
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe("INVALID_DATA");
  expect((await LIST_ATTACHMENTS(new Request(url, { headers }), params)).status).toBe(204);
});

it("removes a file only when no record holds it any more", async () => {
  const blobs = new LocalDiskBlobStore();
  const bytes = async () =>
    (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
      .length;
  const records = getRecordService(org.ctx);
  const [a, b, unused] = await Promise.all(
    ["a.pdf", "b.pdf", "c.pdf"].map(
      async (name) => (await send(org.admin, "Papers", name, PDF)).file,
    ),
  );
  if (!a || !b || !unused) throw new Error("Nothing was stored.");
  /** What is left of the three after a cleanup. */
  const sweep = async (hours: number) => {
    await sweepRecordFiles(org.ctx, blobs, hours);
    const left = await uploadedRecordFiles(org.ctx, [a.id, b.id, unused.id]);
    return left.map((file) => file.name).sort();
  };
  const one = await records.create("Leads", lead({ Papers: [{ id: a.id }, { id: b.id }] }));
  const two = await records.create("Leads", lead({ Papers: [{ id: a.id }] }), {
    cloneFrom: one.id,
  });
  expect(await sweep(24)).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
  expect(await sweep(-1)).toEqual(["a.pdf", "b.pdf"]);
  // One record lets go of a file that another one holds; the bin holds its files too.
  await records.update("Leads", one.id, { Papers: [{ id: b.id }] as never });
  await records.delete("Leads", [one.id]);
  expect(await sweep(-1)).toEqual(["a.pdf", "b.pdf"]);
  const bin = createFixtureRecycleBinService(org.ctx);
  const { entries } = await bin.list({ module: "Leads" });
  await bin.purge(entries.map((entry) => entry.id));
  expect(await sweep(24)).toEqual(["a.pdf", "b.pdf"]);
  const before = await bytes();
  expect(await sweep(-1)).toEqual(["a.pdf"]);
  expect(await bytes()).toBe(before - 1);
  expect((await read(org.admin, two.id, a.id)).status).toBe(200);
});

it("keeps the files of a wizard draft, and gives them to its writer alone", async () => {
  const only = newScreen("One", { x: 0, y: 0 }, [
    newSection("All", ["Last_Name", "Company", "Papers", "Costs"]),
  ]);
  only.buttons.push(newButton("Save", { save: true }));
  const wizard = await getWizards().save(org.ctx, {
    ...{ name: "Papers", module: "Leads", layoutId: "Leads:layout:default", profiles: [] },
    definition: { home: only.id, screens: [only] },
  });
  const paper = (await send(org.admin, "Papers", "offer.pdf", PDF)).file;
  const receipt = (await send(org.admin, "Costs.Receipt", "taxi.pdf", PDF)).file;
  const values = {
    ...{ Last_Name: "L", Company: "C", Papers: [paper] },
    Costs: [{ id: "c1", Receipt: [receipt] }],
  };
  const keep = async (ctx: typeof org.ctx) => {
    const id = randomUUID();
    await saveWizardDraft(ctx, { id, wizard: wizard.id, screen: only.id, values });
    return id;
  };
  const readDraft = async (as: As, draftId: string, fileId: string) =>
    GET_OF_DRAFT(new Request(`${origin}/x`, { headers: headersOf(as) }), {
      params: Promise.resolve({ draftId, fileId }),
    });
  const draft = await keep(org.ctx);
  const blobs = new LocalDiskBlobStore();
  await sweepRecordFiles(org.ctx, blobs, -1);
  for (const { id } of [paper, receipt]) {
    const response = await readDraft(org.admin, draft, id);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PDF);
    expect((await readDraft(member, draft, id)).status).toBe(404);
  }
  // A draft may name any file; that gives nobody a file that somebody else uploaded.
  const other = await keep(member.ctx);
  expect((await readDraft(member, other, receipt.id)).status).toBe(404);
  await getWizards().removeDraft(member.ctx, other);
  // The draft ends with the save; the record holds the files from then on.
  const saved = await submitWizard(org.ctx, wizard.id, {
    ...{ token: draft, button: only.buttons[0]?.id, values },
  });
  await sweepRecordFiles(org.ctx, blobs, -1);
  expect((await read(org.admin, saved.id, paper.id)).status).toBe(200);
  const left = await keep(org.ctx);
  await getRecordService(org.ctx).update("Leads", saved.id, { Papers: null });
  await getWizards().removeDraft(org.ctx, left);
  // One run notes that nothing holds the file any more, a later one deletes it.
  await sweepRecordFiles(org.ctx, blobs, 24);
  await sweepRecordFiles(org.ctx, blobs, -1);
  expect(await uploadedRecordFiles(org.ctx, [paper.id])).toEqual([]);
});

it("keeps pending import images through a sweep and releases them after undo and purge", async () => {
  const blobs = new LocalDiskBlobStore();
  const picture = async (as: As, field: string, name: string) => {
    const result = await send(as, field, name, PNG);
    expect(result.status).toBe(200);
    return result.file;
  };
  const own = await picture(org.admin, "Record_Image", "import.png");
  const custom = await picture(org.admin, "Photos", "custom.png");
  const otherMember = await picture(member, "Record_Image", "another-member.png");
  const pdf = (await send(org.admin, "Papers", "import.pdf", PDF)).file;
  const foreign = await createTestOrganization(org.admin);
  const otherOrg = await uploadRecordFile(
    foreign.ctx,
    blobs,
    {
      fileName: "other-organization.png",
      body: new Blob([PNG]).stream(),
    },
    true,
  );
  const unused = await picture(org.admin, "Record_Image", "unused.png");
  const store = createPostgresTransferStore();
  const transfer = createTransferService({
    records: (ctx, way) =>
      getRecordService(ctx, {
        ...(way === "quiet_import" ? { source: "import" } : {}),
        automation: false,
      }),
    authorize: assertTransferPermission,
    listActors: async (ctx) =>
      (await listMembers(ctx)).map(({ userId, name }) => ({ id: userId, name })),
    store: {
      ...store,
      async addImport(...args) {
        await store.addImport(...args);
        await withOrg(org.ctx, (tx) =>
          tx.execute(sql`
          update record_files set unused_since = now() - interval '2 days'
          where organization_id = ${org.ctx.orgId}
            and id in (${own.id.slice(5)}, ${custom.id.slice(5)}, ${unused.id.slice(5)})
        `),
        );
        await sweepRecordFiles(org.ctx, blobs);
        expect(await uploadedRecordFiles(org.ctx, [own.id, custom.id, unused.id])).toHaveLength(2);
        expect(await uploadedRecordFiles(member.ctx, [otherMember.id])).toEqual([otherMember]);
        expect(await uploadedRecordFiles(foreign.ctx, [otherOrg.id])).toEqual([otherOrg]);
        expect(await uploadedRecordFiles(org.ctx, [pdf.id])).toEqual([pdf]);
        expect(await uploadedRecordFiles(org.ctx, [unused.id])).toEqual([]);
      },
    },
  });
  const fields = ["Last_Name", "Company", "Record_Image", "Photos", "Created_Time"];
  const sourceTime = "2020-01-02T09:00:00Z";
  const { uploadId } = await transfer.previewImport(org.ctx, "Leads", {
    name: "images.csv",
    bytes: new TextEncoder().encode(
      [
        fields.join(","),
        `With Image,Example,${own.id},${custom.id},${sourceTime}`,
        `Reused Image,Example,${own.id},,`,
        `Another User,Example,${otherMember.id},,`,
        `Another Organization,Example,${otherOrg.id},,`,
        `Wrong Type,Example,${pdf.id},,`,
      ].join("\n"),
    ),
    charset: "UTF-8",
  });
  const job = await transfer.runImport(org.ctx, "Leads", uploadId, {
    mode: "add",
    matchField: null,
    mapping: fields.map((field, column) => ({ field, column })),
    defaults: [],
    ignoreEmptyOnUpdate: false,
    triggerAutomation: false,
  });
  expect(job.counts).toMatchObject({ created: 5, warnings: 4, errors: 0 });
  expect(job.rows.map(({ code }) => code)).toEqual(Array(4).fill("image_not_imported"));
  const result = await getRecordService(org.ctx).list("Leads", {
    viewId: "all-leads",
    page: 1,
    perPage: 100,
    filters: { field: "Last_Name", comparator: "equal", value: "With Image" },
  });
  const [record] = result.records;
  if (!record) throw new Error("Expected the imported lead.");
  expect(record.fields).toMatchObject({
    Record_Image: [own],
    Photos: [custom],
    Created_Time: "2020-01-02T09:00:00.000Z",
  });
  const response = await read(org.admin, record.id, own.id);
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  expect((await transfer.undoImport(org.ctx, job.id)).status).toBe("undone");
  expect((await read(org.admin, record.id, own.id)).status).toBe(404);
  await sweepRecordFiles(org.ctx, blobs, -1);
  expect(await uploadedRecordFiles(org.ctx, [own.id])).toEqual([own]);
  const bin = createFixtureRecycleBinService(org.ctx);
  const { entries } = await bin.list({ module: "Leads" });
  await bin.purge(entries.filter(({ recordId }) => recordId === record.id).map(({ id }) => id));
  await sweepRecordFiles(org.ctx, blobs, 24);
  await sweepRecordFiles(org.ctx, blobs, -1);
  expect(await uploadedRecordFiles(org.ctx, [own.id, custom.id])).toEqual([]);
});

it("validates attachment source members in the route's organization", async () => {
  const records = getRecordService(org.ctx);
  const parent = await records.create("Leads", lead({ Last_Name: "Attachment Parent" }));
  const params = { params: Promise.resolve({ module: "Leads", recordId: parent.id }) };
  const url = `${origin}/crm/v2.2/Leads/${parent.id}/Attachments`;
  const headers = headersOf(org.admin);
  const sendSource = (createdBy: string) => {
    const body = new FormData();
    body.set("attachmentUrl", "https://example.test/file");
    body.set(
      "source",
      JSON.stringify({ Created_By: createdBy, Created_Time: "2020-01-02T12:00:00+03:00" }),
    );
    return ADD_ATTACHMENT(new Request(url, { method: "POST", headers, body }), params);
  };
  const outsider = await createTestUser();
  const invalid = await sendSource(outsider.user.id);
  expect(invalid.status).toBe(400);
  expect(Object.keys((await invalid.json()).details.fields)).toEqual(["Created_By"]);
  expect((await LIST_ATTACHMENTS(new Request(url, { headers }), params)).status).toBe(204);

  expect((await sendSource(member.user.id)).status).toBe(201);
  const data = (await (await LIST_ATTACHMENTS(new Request(url, { headers }), params)).json()).data;
  expect(data[0]).toMatchObject({
    Created_By: { id: member.user.id },
    Created_Time: "2020-01-02T09:00:00.000Z",
  });
  expect(await records.get("Leads", parent.id)).toEqual(parent);
  const { events } = await getRecordHistoryService(org.ctx).list("Leads", parent.id, {
    perPage: 20,
  });
  expect(events.find(({ kind }) => kind === "attachment_added")?.actor.id).toBe(org.ctx.userId);
});

describe("a file of a widget", () => {
  const LONG = "F".repeat(MAX_FIELD_API_NAME);
  const paperField = everyField.find(({ apiName }) => apiName === "Papers");
  let widget: string;
  let own: Awaited<ReturnType<typeof createTestOrganization>>;
  let guest: Awaited<ReturnType<typeof addAccessTestMember>>;
  beforeAll(async () => {
    own = await createTestOrganization();
    guest = await addAccessTestMember(own.ctx, { profile: "standard" });
    await addTestFields(own.ctx, "Leads", [
      ...everyField.filter((field) => field.upload),
      { ...paperField, apiName: LONG, label: "Long" },
      {
        ...{ ...paperField, apiName: "Rows", label: "Rows", dataType: "subform" },
        upload: undefined,
        subform: {
          ...{ type: "standard", maxRows: 5, reorder: true },
          columns: [
            { apiName: LONG, label: "Long", dataType: "fileupload", upload: { maxFiles: 1 } },
          ],
        },
      },
    ] as Parameters<typeof addTestFields>[2]);
    await setClientCodeEnabled(own.ctx, true);
    ({ id: widget } = await getWidgets().create(own.ctx, {
      ...{ name: "Papers", description: "", type: "web_tab", module: null },
      ...{ hosting: "external", page: "https://example.com/papers", hosts: [] },
    }));
  });

  const address = (more: Record<string, string>) =>
    `${origin}/crm/v2.2/client_code/files?${new URLSearchParams({ widget, module: "Leads", ...more })}`;
  const signedIn = (as: As) => {
    const headers = headersOf(as);
    headers.set("X-CRM-ORG", own.ctx.orgSlug);
    return headers;
  };
  const put = async (as: As, name: string, body: string, field = "Papers") => {
    const headers = signedIn(as);
    headers.set("X-File-Name", encodeURIComponent(name));
    const response = await WIDGET_SENDS(
      new Request(address({ field }), { method: "POST", headers, body: new Blob([body]) }),
      {},
    );
    const answer = await response.json();
    return { status: response.status, body: answer, file: answer.data?.[0] as RecordFile };
  };
  const attach = async (as: As, record: string, name: string, body: string) => {
    const form = new FormData();
    form.set("file", new File([body], name));
    const response = await WIDGET_SENDS(
      new Request(address({ record }), { method: "POST", headers: signedIn(as), body: form }),
      {},
    );
    return { status: response.status, body: await response.json() };
  };
  const get = (as: As, record: string, file: string) =>
    WIDGET_READS(new Request(address({ record, file }), { headers: signedIn(as) }), {});
  type Answer = {
    value?: { Papers?: RecordFile[] };
    error?: { code: string; message: string; fields?: Record<string, string[]> };
  };
  const callAs = (ctx: typeof own.ctx, request: readonly unknown[]) =>
    answerCall(ctx, { source: { kind: "widget", id: widget }, request }) as Promise<Answer>;
  const call = (...request: unknown[]) => callAs(own.ctx, request);

  it("joins the files a field holds already, up to the number the field takes", async () => {
    const max = everyField.find(({ apiName }) => apiName === "Papers")?.upload?.maxFiles ?? 0;
    expect(max).toBeGreaterThan(1);
    const first = (await put(own.admin, "first.pdf", PDF)).file;
    const { id } = await getRecordService(own.ctx).create("Leads", lead({ Papers: [first] }));
    for (let count = 2; count <= max; count++) {
      const held = (await call("get", "Leads", id)).value?.Papers ?? [];
      const { file } = await put(own.admin, `${count}.pdf`, PDF);
      const saved = await call("update", "Leads", id, { Papers: [...held, file] });
      expect(saved.value?.Papers).toMatchObject([...held.map(({ id }) => ({ id })), file]);
    }
    const held = (await call("get", "Leads", id)).value?.Papers ?? [];
    expect(held).toHaveLength(max);
    expect(held[0]).toMatchObject(first);
    const { file } = await put(own.admin, "over.pdf", PDF);
    const refused = await call("update", "Leads", id, { Papers: [...held, file] });
    expect(refused.error?.fields?.Papers).toEqual([`At most ${max} files are possible.`]);
    const still = (await call("get", "Leads", id)).value?.Papers;
    expect(still?.map((one) => one.id)).toEqual(held.map((one) => one.id));
    const response = await get(own.admin, id, first.id);
    expect(await response.text()).toBe(PDF);
  });

  it("is not lost when two people add one at the same time", async () => {
    // Each has a page of their own, which remembers what their widget read.
    const people = [own, guest].map((person) => {
      const memory = new LastRead();
      const ask = (...request: unknown[]) =>
        memory.ask(request, (asked) => callAs(person.ctx, asked)) as Promise<Answer>;
      return { ask, as: person === own ? own.admin : guest };
    });
    // The administrator sees it as well.
    const { id } = await getRecordService(guest.ctx).create("Leads", lead({}));
    const add = async ({ ask, as }: (typeof people)[number], name: string) => {
      const { file } = await put(as, name, PDF);
      const held = (await ask("get", "Leads", id)).value?.Papers ?? [];
      return () => ask("update", "Leads", id, { Papers: [...held, file] });
    };
    // Both have read the field before either writes.
    const saves = await Promise.all(people.map((person, at) => add(person, `${at}.pdf`)));
    const answers = await Promise.all(saves.map((save) => save()));
    const [late, ...others] = answers.flatMap(({ error }, index) => (error ? [index] : []));
    expect(others).toEqual([]);
    expect(answers[late ?? 0]?.error).toMatchObject({
      code: "record_changed",
      message: "This record changed while you were editing.",
    });
    const again = await add(people[late ?? 0] as (typeof people)[number], `${late}.pdf`);
    expect((await again()).error).toBeUndefined();
    const names = ((await call("get", "Leads", id)).value?.Papers ?? []).map(({ name }) => name);
    expect(names.sort()).toEqual(["0.pdf", "1.pdf"]);
  });

  it("goes into a field with the longest name, also in a row", async () => {
    const { file } = await put(own.admin, "a.pdf", PDF, LONG);
    const row = (await put(own.admin, "b.pdf", PDF, `Rows.${LONG}`)).file;
    const { id } = await getRecordService(own.ctx).create("Leads", lead({}));
    const saved = await call("update", "Leads", id, { [LONG]: [file], Rows: [{ [LONG]: [row] }] });
    expect(saved.value).toMatchObject({ [LONG]: [file], Rows: [{ [LONG]: [row] }] });
  });

  it("is sent and read up to its limit, whatever the attachments of a record may hold", async () => {
    const { id } = await getRecordService(own.ctx).create("Leads", lead({}));
    const size = CLIENT_CODE_LIMITS.fileBytes;
    const url = `${origin}/crm/v2.2/Leads/${id}/Attachments`;
    const byHand = async (bytes: number) => {
      const body = new FormData();
      body.set("file", new File(["a".repeat(bytes)], "large.txt"));
      const response = await ADD_ATTACHMENT(
        new Request(url, { method: "POST", headers: signedIn(own.admin), body }),
        { params: Promise.resolve({ module: "Leads", recordId: id }) },
      );
      expect(response.status).toBe(201);
      return (await response.json()).data[0].details.id as string;
    };
    expect((await get(own.admin, id, await byHand(size + 1))).status).toBe(413);
    const fits = await get(own.admin, id, await byHand(size));
    expect((await fits.arrayBuffer()).byteLength).toBe(size);
    expect((await attach(own.admin, id, "over.txt", "a".repeat(size + 1))).status).toBe(413);
    expect((await attach(own.admin, id, "full.txt", "a".repeat(size))).status).toBe(201);
  });

  it("goes to the attachments and is read from there", async () => {
    const { id } = await getRecordService(own.ctx).create("Leads", lead({}));
    const { status, body } = await attach(own.admin, id, "Şartname.pdf", PDF);
    expect(status).toBe(201);
    const response = await get(own.admin, id, body.data[0].details.id);
    expect(response.headers.get("Content-Disposition")).toContain("%C5%9Eartname.pdf");
    expect(await response.text()).toBe(PDF);
    expect((await attach(own.admin, id, "page.html", "<script>")).status).toBe(415);
  });

  it("is refused where the person or the rules of files refuse it", async () => {
    expect((await put(own.admin, "a.exe", "MZ")).body.message).toBe(
      "This file type is not allowed.",
    );
    expect((await put(own.admin, "a.pdf", "text")).status).toBe(400);
    expect((await put(own.admin, "a.pdf", PDF, "Company")).status).toBe(400);
    const { file } = await put(own.admin, "secret.pdf", PDF);
    const { id } = await getRecordService(own.ctx).create("Leads", lead({ Papers: [file] }));
    await putModuleDefaults(own.ctx, { defaults: [{ module: "Leads", level: "private" }] });
    expect((await get(guest, id, file.id)).status).toBe(404);
    expect((await attach(guest, id, "a.pdf", PDF)).status).toBe(404);
    await putModuleDefaults(own.ctx, { defaults: [{ module: "Leads", level: "public_read" }] });
    expect((await get(guest, id, file.id)).status).toBe(200);
    const standard = (await listProfiles(own.ctx)).find((profile) => profile.kind === "standard");
    await putFieldPermissions(own.ctx, {
      ...{ profileId: standard?.id ?? "", module: "Leads" },
      fields: [{ field: "Papers", access: "read_only" }],
    });
    expect((await get(guest, id, file.id)).status).toBe(200);
    expect((await put(guest, "a.pdf", PDF)).body.message).toBe("This field is read-only.");
    await putFieldPermissions(own.ctx, {
      ...{ profileId: standard?.id ?? "", module: "Leads" },
      fields: [{ field: "Papers", access: "hidden" }],
    });
    expect((await get(guest, id, file.id)).status).toBe(404);
    // A hidden field is not told apart from one that does not exist.
    expect((await put(guest, "a.pdf", PDF)).body.message).toBe("Name an image or file field.");
  });

  it("is counted, and ends with the switch", async () => {
    const other = await addAccessTestMember(own.ctx, { profile: "administrator" });
    for (let count = 0; count < CLIENT_CODE_LIMITS.filesPerMinute; count++)
      expect((await get(other, "1", "none")).status).toBe(404);
    expect((await get(other, "1", "none")).status).toBe(403);
    await setClientCodeEnabled(own.ctx, false);
    expect((await put(guest, "a.pdf", PDF)).body.message).toBe(
      "This script or widget has been switched off.",
    );
  });
});
