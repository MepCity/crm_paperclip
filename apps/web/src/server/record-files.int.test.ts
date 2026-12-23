import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listProfiles, putFieldPermissions, putModuleDefaults } from "@crm/core/access";
import { LocalDiskBlobStore, sweepRecordFiles, uploadedRecordFiles } from "@crm/core/attachments";
import { addTestFields, everyField, fieldBase } from "@crm/core/customization/test-fields";
import type { RecordFile } from "@crm/core/records";
import { createFixtureRecycleBinService } from "@crm/core/records/fixture";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { newButton, newScreen, newSection } from "@crm/core/wizards";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET } from "@/app/crm/v2.2/[module]/[recordId]/files/[fileId]/route";
import { POST } from "@/app/crm/v2.2/[module]/actions/upload_file/route";
import { GET as GET_OF_DRAFT } from "@/app/crm/v2.2/wizards/drafts/[draftId]/files/[fileId]/route";
import { getRecordService } from "@/lib/records";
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
