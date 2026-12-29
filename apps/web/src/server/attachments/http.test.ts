import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { standardPermissions } from "@crm/core/access/catalogue";
import {
  BlobNotFoundError,
  createUploadBatchRegistry,
  LocalDiskBlobStore,
} from "@crm/core/attachments";
import { ATTACHMENT_PARENT_MODULES } from "@crm/core/attachments/modules";
import { NotFoundError } from "@crm/core/errors";
import type { OrgContext, RecordData } from "@crm/core/records";
import {
  createFixtureAttachmentLifecycle,
  createFixtureRecordService,
  createFixtureRecycleBinService,
} from "@crm/core/records/fixture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AttachmentDeps, type AttachmentParams, handleAttachmentRequest } from "./http";

let dir: string;
vi.mock("@crm/core", async (original) => ({
  ...(await original<typeof import("@crm/core")>()),
  listMembers: async (ctx: OrgContext) => [{ userId: ctx.userId }],
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<typeof import("@crm/core/access")>()),
  currentAccessSnapshot: async (ctx: OrgContext) => ({
    profileKind: ctx.role === "admin" ? "administrator" : "standard",
    permissions: { ...standardPermissions(), importModules: [] },
  }),
}));

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "attachments-http-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup(orgId: string = randomUUID(), blobDir = dir, role: OrgContext["role"] = "admin") {
  const ctx: OrgContext = {
    orgId,
    orgSlug: "attachments-http",
    orgName: "Fixture Organization",
    userId: "test-user",
    role,
  };
  const afterWrite = vi.fn(async () => {});
  const sourceRecords = createFixtureRecordService(ctx, {
    source: "import",
    listMemberIds: async () => ["test-user", "source-user", "source-editor"],
    writeObserver: { assertEditable: async () => {}, afterWrite },
  });
  const deps: AttachmentDeps = {
    ctx,
    records: createFixtureRecordService(ctx),
    lifecycle: createFixtureAttachmentLifecycle(ctx),
    blobs: new LocalDiskBlobStore(blobDir),
    batches: createUploadBatchRegistry(),
    memberNames: async () => new Map([["test-user", "Test User"]]),
    sourceMemberIds: async () => new Set(["test-user", "source-user", "source-editor"]),
    sourceRecords: () => sourceRecords,
    readDocument: async () => {
      throw new NotFoundError();
    },
  };
  return { ...deps, afterWrite, history: sourceRecords.history };
}

const PDF = () => new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\n");
const call = (
  deps: AttachmentDeps,
  params: AttachmentParams,
  init: RequestInit & { query?: string } = {},
) =>
  handleAttachmentRequest(
    deps,
    params,
    new Request(`http://localhost/crm/v2.2/x${init.query ?? ""}`, init),
  );
const form = (entries: Record<string, string | File>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
};
const pdf = (name = "report.pdf") => new File([PDF()], name, { type: "application/pdf" });
async function lead(deps: AttachmentDeps) {
  return (await deps.records.create("Leads", { Last_Name: "Example", Company: "Example Co" })).id;
}
const post = (deps: AttachmentDeps, id: string, body: FormData, batch?: string, module = "Leads") =>
  call(
    deps,
    { module, recordId: id },
    {
      method: "POST",
      body,
      headers: batch ? { "X-Upload-Batch": batch } : {},
    },
  );

function expectWindowArgs(
  seen: { page?: number; perPage?: number; sort?: unknown; filters?: unknown }[],
  parentId: string,
  pages: number[],
) {
  expect(seen.map((q) => q.page)).toEqual(pages);
  for (const q of seen) {
    expect(q.sort).toEqual({ field: "Created_Time", order: "desc" });
    expect(q.filters).toEqual({
      field: "Parent_Id",
      comparator: "equal",
      value: { module: "Leads", id: parentId },
    });
  }
}

// Exercise the lifecycle cleanup consumer without adding a transport or scheduler.
async function cleanup(deps: AttachmentDeps) {
  for (const intent of deps.lifecycle.cleanupIntents()) {
    try {
      await deps.blobs.delete({ orgId: deps.ctx.orgId, attachmentId: intent.attachmentId });
      deps.lifecycle.acknowledgeCleanup(intent.attachmentId);
    } catch {
      // Failed cleanup remains queued for a later retry.
    }
  }
}
async function purge(deps: AttachmentDeps) {
  const bin = createFixtureRecycleBinService(deps.ctx);
  await bin.purge((await bin.list()).entries.map((entry) => entry.id));
}

describe("Attachments HTTP handlers", () => {
  it.each(["file", "link"])(
    "keeps source attribution for a %s and logs the real writer",
    async (type) => {
      const deps = setup();
      const id = await lead(deps);
      const before = await deps.records.get("Leads", id);
      deps.memberNames = async () =>
        new Map([
          ["source-user", "Source User"],
          ["source-editor", "Source Editor"],
        ]);
      const values = {
        Created_Time: "2020-01-02T11:04:05.123456+03:00",
        Modified_Time: "2020-01-03T06:04:05-02:00",
        Created_By: "source-user",
        Modified_By: "source-editor",
        Owner: "source-editor",
      };
      const body = form(
        type === "file" ? { file: pdf() } : { attachmentUrl: "https://example.test/doc" },
      );
      body.set(
        "source",
        type === "file"
          ? new Blob([JSON.stringify(values)], { type: "application/json" })
          : JSON.stringify(values),
      );
      const response = await post(deps, id, body);
      expect(response.status, await response.clone().text()).toBe(201);
      const attachmentId = (await response.json()).data[0].details.id;
      const listed = await (await call(deps, { module: "Leads", recordId: id })).json();
      expect(listed.data[0]).toMatchObject({
        Created_Time: "2020-01-02T08:04:05.123456Z",
        Modified_Time: "2020-01-03T08:04:05.000Z",
        Created_By: { id: "source-user", name: "Source User" },
        Owner: { id: "source-editor", name: "Source Editor" },
      });
      expect((await deps.records.get("Attachments", attachmentId)).fields.Modified_By).toBe(
        "source-editor",
      );
      expect(await deps.records.get("Leads", id)).toEqual(before);
      const { events } = await deps.history.list("Leads", id, { perPage: 20 });
      expect(events.find(({ kind }) => kind === "attachment_added")?.actor.id).toBe(
        deps.ctx.userId,
      );
      expect(deps.afterWrite).not.toHaveBeenCalled();
    },
  );

  it("refuses the source part to a member without import permission and accepts a normal upload", async () => {
    const deps = setup(undefined, dir, "member");
    const id = await lead(deps);
    expect((await post(deps, id, form({ file: pdf(), source: "{" }))).status).toBe(403);
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);
    expect(await readdir(dir)).toEqual([]);

    const response = await post(deps, id, form({ file: pdf() }));
    expect(response.status).toBe(201);
    const { data } = await (await call(deps, { module: "Leads", recordId: id })).json();
    expect(data[0].Created_By).toEqual({ id: "test-user", name: "Test User" });
  });

  it.each([
    ["{", "source"],
    ["null", "source"],
    ['{"other":true}', "other"],
    ['{"Created_Time":"2020-02-30T12:00:00Z"}', "Created_Time"],
    ['{"Created_Time":"2020-02-28T12:00:00"}', "Created_Time"],
    ['{"Modified_Time":"2099-01-01T12:00:00Z"}', "Modified_Time"],
    [
      '{"Created_Time":"2020-01-01T12:00:00.0012Z","Modified_Time":"2020-01-01T12:00:00.0011Z"}',
      "Modified_Time",
    ],
    ['{"Owner":"foreign-user"}', "Owner"],
    ['{"Created_By":null}', "Created_By"],
    ['{"Modified_By":"unknown-user"}', "Modified_By"],
  ])("refuses invalid source values for %s", async (source, key) => {
    const deps = setup();
    const id = await lead(deps);
    const response = await post(deps, id, form({ file: pdf(), source }));
    expect(response.status).toBe(400);
    expect(Object.keys((await response.json()).details.fields)).toEqual([key]);
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);
    expect(await readdir(dir)).toEqual([]);
  });
  it("rejects records without attachments before reading records or processing attachment inputs", async () => {
    const deps = setup();
    deps.records.get = async () => {
      throw new Error("Unsupported attachment parents must not reach record lookup.");
    };
    const parent = { module: "DealHistory", recordId: randomUUID() };
    const attachment = { ...parent, attachmentId: randomUUID() };
    for (const [params, init] of [
      [parent, {}],
      [parent, { method: "POST", body: form({ file: pdf() }) }],
      [parent, { method: "POST", body: form({ attachmentUrl: "https://example.test/doc" }) }],
      [attachment, {}],
      [attachment, { method: "DELETE" }],
    ] as const) {
      const response = await call(deps, params, init);
      expect(response.status).toBe(404);
      expect((await response.json()).code).toBe("not_found");
    }
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
  });

  it.each(["Tasks", "Events", "Calls", "Campaigns", "Cases", "Solutions"])(
    "serves %s files and links with pagination and parent/tenant isolation",
    async (module) => {
      const deps = setup();
      const parent = await deps.records.create(
        module,
        module === "Events"
          ? {
              Event_Title: "Synthetic",
              Meeting_Venue__s: "In-office",
              Start_DateTime: "2030-01-01T10:00:00Z",
              End_DateTime: "2030-01-01T11:00:00Z",
            }
          : module === "Campaigns"
            ? { Type: "Conference", Campaign_Name: "Synthetic" }
            : module === "Calls"
              ? {
                  Subject: "Synthetic",
                  Call_Type: "Outbound",
                  Call_Start_Time: "2030-01-01T10:00:00Z",
                  Outgoing_Call_Status: "Scheduled",
                }
              : module === "Solutions"
                ? { Solution_Title: "Synthetic", Question: "Q", Answer: "A" }
                : module === "Cases"
                  ? { Subject: "Synthetic", Status: "New", Case_Origin: "Phone" }
                  : { Subject: "Synthetic" },
      );
      const params = { module, recordId: parent.id };
      const created = await post(deps, parent.id, form({ file: pdf() }), undefined, module);
      expect(created.status).toBe(201);
      const attachmentId = (await created.json()).data[0].details.id;
      const linked = await post(
        deps,
        parent.id,
        form({ attachmentUrl: "https://example.test/doc" }),
        undefined,
        module,
      );
      expect(linked.status).toBe(201);
      const linkId = (await linked.json()).data[0].details.id;
      const pages = [];
      for (const page of [1, 2]) {
        const response = await call(deps, params, { query: `?page=${page}&per_page=1` });
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.info).toEqual({
          page,
          per_page: 1,
          count: 1,
          total: 2,
          more_records: page === 1,
        });
        pages.push(body.data[0].id);
      }
      expect(pages.sort()).toEqual([attachmentId, linkId].sort());
      const item = { ...params, attachmentId };
      expect(new Uint8Array(await (await call(deps, item)).arrayBuffer())).toEqual(PDF());
      expect((await call(deps, { ...params, attachmentId: linkId })).status).toBe(409);
      const other = setup(randomUUID());
      const hidden = setup(deps.ctx.orgId);
      hidden.records = {
        ...hidden.records,
        get: async () => {
          throw new NotFoundError();
        },
      };
      for (const unauthorized of [other, hidden]) {
        expect((await call(unauthorized, params)).status).toBe(404);
        expect(
          (await post(unauthorized, parent.id, form({ file: pdf() }), undefined, module)).status,
        ).toBe(404);
        expect(
          (
            await post(
              unauthorized,
              parent.id,
              form({ attachmentUrl: "https://example.test/doc" }),
              undefined,
              module,
            )
          ).status,
        ).toBe(404);
        expect((await call(unauthorized, item)).status).toBe(404);
        expect((await call(unauthorized, item, { method: "DELETE" })).status).toBe(404);
      }
      expect((await call(deps, item)).status).toBe(200);
      expect((await call(deps, item, { method: "DELETE" })).status).toBe(200);
      expect(
        (await call(deps, { ...params, attachmentId: linkId }, { method: "DELETE" })).status,
      ).toBe(200);
      expect((await call(deps, params)).status).toBe(204);
      expect((await call(deps, item)).status).toBe(404);
    },
  );

  it("uploads a file, lists it, downloads it and deletes it", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ file: pdf() }));
    expect(created.status).toBe(201);
    const { data } = await created.json();
    expect(data[0]).toMatchObject({
      code: "SUCCESS",
      details: { File_Name: "report.pdf", Size: PDF().length, $type: "file" },
    });
    const attachmentId = data[0].details.id;

    const listed = await call(deps, { module: "Leads", recordId: id });
    expect(listed.status).toBe(200);
    const body = await listed.json();
    expect(body.info).toEqual({ page: 1, per_page: 20, count: 1, total: 1, more_records: false });
    expect(body.data[0]).toMatchObject({
      id: attachmentId,
      File_Name: "report.pdf",
      $type: "file",
      Created_By: { id: "test-user", name: "Test User" },
    });
    expect(body.data[0]).not.toHaveProperty("$link_url");

    const params = { module: "Leads", recordId: id, attachmentId };
    const downloaded = await call(deps, params);
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("x-content-type-options")).toBe("nosniff");
    expect(downloaded.headers.get("cache-control")).toBe("private, no-store");
    expect(downloaded.headers.get("content-disposition")).toContain("filename*=UTF-8''report.pdf");
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(PDF());

    const removed = await call(deps, params, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ data: [{ code: "SUCCESS" }] });
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);
    expect((await call(deps, params)).status).toBe(404);
  });

  it("adds a link and refuses to download it", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ attachmentUrl: "https://example.test/doc" }));
    expect(created.status).toBe(201);
    const attachmentId = (await created.json()).data[0].details.id;
    const listed = await (await call(deps, { module: "Leads", recordId: id })).json();
    expect(listed.data[0]).toMatchObject({ $type: "link", $link_url: "https://example.test/doc" });
    const response = await call(deps, { module: "Leads", recordId: id, attachmentId });
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("INVALID_DATA");
    const bad = await post(deps, id, form({ attachmentUrl: "javascript:alert(1)" }));
    expect(bad.status).toBe(400);
  });

  it("rejects both inputs or none with INVALID_DATA", async () => {
    const deps = setup();
    const id = await lead(deps);
    for (const body of [form({}), form({ file: pdf(), attachmentUrl: "https://example.test" })]) {
      const response = await post(deps, id, body);
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe("INVALID_DATA");
    }
  });

  it("rejects repeated multipart file parts without storing either attachment", async () => {
    const deps = setup();
    const id = await lead(deps);
    const body = form({ file: pdf("first.pdf") });
    body.append("file", pdf("second.pdf"));
    const response = await post(deps, id, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "INVALID_DATA",
      details: { fields: { file: expect.any(Array) } },
    });
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);
  });

  it("rejects disallowed types and mismatching content with 415", async () => {
    const deps = setup();
    const id = await lead(deps);
    const html = new File(["<html></html>"], "page.html", { type: "text/html" });
    const fake = new File(["not a pdf"], "fake.pdf", { type: "application/pdf" });
    for (const file of [html, fake]) {
      const response = await post(deps, id, form({ file }));
      expect(response.status).toBe(415);
      expect((await response.json()).code).toBe("TYPE_NOT_ALLOWED");
    }
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
  });

  it("enforces the batch file count (10 accepted, 11th rejected)", async () => {
    const deps = setup();
    const id = await lead(deps);
    const batch = randomUUID();
    for (let n = 0; n < 10; n++)
      expect((await post(deps, id, form({ file: pdf(`f${n}.pdf`) }), batch)).status).toBe(201);
    const over = await post(deps, id, form({ file: pdf("f10.pdf") }), batch);
    expect(over.status).toBe(413);
    expect((await over.json()).code).toBe("LIMIT_EXCEEDED");
    expect((await post(deps, id, form({ file: pdf("other.pdf") }), randomUUID())).status).toBe(201);
  });

  it("enforces the batch byte budget at the exact limit for note parents", async () => {
    const deps = setup();
    const leadId = await lead(deps);
    const note = await deps.records.create("Notes", {
      Parent_Id: { module: "Leads", id: leadId },
      Note_Content: "Body",
    });
    const text = (bytes: number, name: string) =>
      new File([new Uint8Array(bytes).fill(97)], name, { type: "text/plain" });
    const batch = randomUUID();
    const first = await post(
      deps,
      note.id,
      form({ file: text(10_000_000, "a.txt") }),
      batch,
      "Notes",
    );
    expect(first.status).toBe(201);
    const exact = await post(
      deps,
      note.id,
      form({ file: text(10_000_000, "b.txt") }),
      batch,
      "Notes",
    );
    expect(exact.status).toBe(201);
    const over = await post(deps, note.id, form({ file: text(1, "c.txt") }), batch, "Notes");
    expect(over.status).toBe(413);
    const single = await post(
      deps,
      note.id,
      form({ file: text(20_000_001, "d.txt") }),
      randomUUID(),
      "Notes",
    );
    expect(single.status).toBe(413);
  });

  it("returns 404 for a missing parent, an unsupported module and a foreign organization", async () => {
    const deps = setup();
    const id = await lead(deps);
    expect((await call(deps, { module: "Leads", recordId: "999" })).status).toBe(404);
    expect((await post(deps, "999", form({ file: pdf() }))).status).toBe(404);
    expect((await call(deps, { module: "Tasks", recordId: id })).status).toBe(404);
    const created = await post(deps, id, form({ file: pdf() }));
    const attachmentId = (await created.json()).data[0].details.id;
    const other = setup(randomUUID());
    expect((await call(other, { module: "Leads", recordId: id, attachmentId })).status).toBe(404);
    const otherLead = await lead(deps);
    expect((await call(deps, { module: "Leads", recordId: otherLead, attachmentId })).status).toBe(
      404,
    );
  });

  it("encodes Turkish, quoted and slash-containing names in the download header", async () => {
    const deps = setup();
    const id = await lead(deps);
    const name = 'Çalışma "özet".pdf';
    const created = await post(deps, id, form({ file: pdf(name) }));
    expect(created.status).toBe(201);
    const attachmentId = (await created.json()).data[0].details.id;
    const response = await call(deps, { module: "Leads", recordId: id, attachmentId });
    const header = response.headers.get("content-disposition") ?? "";
    expect(header.startsWith("attachment;")).toBe(true);
    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain("%C3%87"); // Ç
    expect(header).toContain("%22"); // quote
    expect(header).toMatch(/^attachment; filename="[^"\\]*"; filename\*=/);
    const slashed = await post(deps, id, form({ file: pdf("dir/evil.pdf") }));
    const slashId = (await slashed.json()).data[0].details.id;
    const slashHeader =
      (await call(deps, { module: "Leads", recordId: id, attachmentId: slashId })).headers.get(
        "content-disposition",
      ) ?? "";
    expect(slashHeader).toContain("filename*=UTF-8''evil.pdf");
  });

  it("retains the cleanup intent when blob deletion fails after purge", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ file: pdf() }));
    const attachmentId = (await created.json()).data[0].details.id;

    deps.blobs.delete = async () => {
      throw new Error("Disk write error");
    };

    const removed = await call(
      deps,
      { module: "Leads", recordId: id, attachmentId },
      { method: "DELETE" },
    );
    expect(removed.status).toBe(200);
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
    await purge(deps);
    await cleanup(deps);
    const intents = deps.lifecycle.cleanupIntents();
    expect(intents.length).toBe(1);
    expect(intents[0]?.attachmentId).toBe(attachmentId);
  });

  it("restores HTTP-deleted attachments with the same downloadable bytes", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ file: pdf() }));
    const attachmentId = (await created.json()).data[0].details.id;
    const params = { module: "Leads", recordId: id, attachmentId };
    expect((await call(deps, params, { method: "DELETE" })).status).toBe(200);
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
    expect((await call(deps, params)).status).toBe(404);
    const bin = createFixtureRecycleBinService(deps.ctx);
    await bin.restore((await bin.list()).entries.map((entry) => entry.id));
    const downloaded = await call(deps, params);
    expect(downloaded.status).toBe(200);
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(PDF());
  });

  it("removes bytes and acknowledges cleanup only after HTTP delete and purge", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ file: pdf() }));
    const attachmentId = (await created.json()).data[0].details.id;
    const params = { module: "Leads", recordId: id, attachmentId };
    const key = { orgId: deps.ctx.orgId, attachmentId };
    expect((await call(deps, params, { method: "DELETE" })).status).toBe(200);
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
    expect(new Uint8Array(await new Response(await deps.blobs.read(key)).arrayBuffer())).toEqual(
      PDF(),
    );
    await purge(deps);
    expect(deps.lifecycle.cleanupIntents()).toEqual([{ attachmentId, storageKey: attachmentId }]);
    await cleanup(deps);
    await expect(deps.blobs.read(key)).rejects.toBeInstanceOf(BlobNotFoundError);
    expect(deps.lifecycle.cleanupIntents()).toEqual([]);
    expect((await call(deps, params)).status).toBe(404);
  });

  it("validates pagination parameters and handles multi-page listing", async () => {
    const deps = setup();
    const id = await lead(deps);
    const badPage = await call(deps, { module: "Leads", recordId: id }, { query: "?page=0" });
    expect(badPage.status).toBe(400);
    expect((await badPage.json()).code).toBe("INVALID_DATA");

    const badPerPage = await call(
      deps,
      { module: "Leads", recordId: id },
      { query: "?per_page=-5" },
    );
    expect(badPerPage.status).toBe(400);
    expect((await badPerPage.json()).code).toBe("INVALID_DATA");

    await post(deps, id, form({ file: pdf("1.pdf") }));
    await post(deps, id, form({ file: pdf("2.pdf") }));

    const page1 = await call(
      deps,
      { module: "Leads", recordId: id },
      { query: "?page=1&per_page=1" },
    );
    expect(page1.status).toBe(200);
    const body1 = await page1.json();
    expect(body1.info).toEqual({ page: 1, per_page: 1, count: 1, total: 2, more_records: true });
    expect(body1.data.length).toBe(1);

    const page2 = await call(
      deps,
      { module: "Leads", recordId: id },
      { query: "?page=2&per_page=1" },
    );
    expect(page2.status).toBe(200);
    const body2 = await page2.json();
    expect(body2.info).toEqual({ page: 2, per_page: 1, count: 1, total: 2, more_records: false });

    const page3 = await call(
      deps,
      { module: "Leads", recordId: id },
      { query: "?page=3&per_page=1" },
    );
    expect(page3.status).toBe(204);
  });

  it("returns the ready total for the requested parent with the first page of 20", async () => {
    const deps = setup();
    const id = await lead(deps);
    const other = await lead(deps);
    const foreign = setup();
    const foreignId = await lead(foreign);
    for (let index = 0; index < 26; index++)
      await post(deps, id, form({ attachmentUrl: `https://example.test/doc/${index}` }));
    await post(deps, other, form({ attachmentUrl: "https://example.test/other" }));
    await post(foreign, foreignId, form({ attachmentUrl: "https://example.test/foreign" }));
    await deps.records.create(
      "Attachments",
      {
        File_Name: "pending.pdf",
        Size: "10",
        Parent_Id: { module: "Leads", id },
        $type: "file",
      },
      { attachedFile: true },
    );

    const count = vi.spyOn(deps.records, "count");
    const list = vi.spyOn(deps.records, "list");
    const parent = { module: "Leads", recordId: id };
    const first = await (await call(deps, parent)).json();
    expect(first.data).toHaveLength(20);
    expect(first.info).toMatchObject({ count: 20, total: 26, more_records: true });
    expect(list).toHaveBeenCalledExactlyOnceWith(
      "Attachments",
      expect.objectContaining({ perPage: 20, page: 1 }),
    );
    expect(count).toHaveBeenCalledOnce();
    const second = await (await call(deps, parent, { query: "?page=2" })).json();
    expect(second.data).toHaveLength(6);
    expect(second.info).toMatchObject({ count: 6, total: 26, more_records: false });
  });

  it("rejects per_page above the cap with INVALID_DATA", async () => {
    const deps = setup();
    const id = await lead(deps);
    const res = await call(deps, { module: "Leads", recordId: id }, { query: "?per_page=201" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_DATA");
  });

  it("serves any page of 5,000 attachments with a constant number of list calls", async () => {
    const deps = setup();
    const id = await lead(deps);
    const total = 5000;
    const all: RecordData[] = Array.from({ length: total }, (_, i) => ({
      id: `att-${i}`,
      fields: {
        File_Name: `f${i}.pdf`,
        Size: 1,
        $type: "file",
        Created_Time: "t",
        Modified_Time: "t",
      },
    })) as unknown as RecordData[];
    let calls = 0;
    const seen: { page?: number; perPage?: number; sort?: unknown; filters?: unknown }[] = [];
    const realList = deps.records.list.bind(deps.records);
    deps.records.list = (async (
      module: string,
      query: { page?: number; perPage?: number; sort?: unknown; filters?: unknown },
    ) => {
      if (module !== "Attachments") return realList(module, query as never);
      calls++;
      seen.push(query);
      const perPage = query.perPage ?? 100;
      const from = ((query.page ?? 1) - 1) * perPage;
      return { records: all.slice(from, from + perPage), moreRecords: from + perPage < total };
    }) as never;
    deps.lifecycle.isReady = () => true;
    vi.spyOn(deps.records, "count").mockResolvedValue(total);
    const run = async (query: string) => {
      calls = 0;
      seen.length = 0;
      const res = await call(deps, { module: "Leads", recordId: id }, { query });
      return { body: await res.json(), calls };
    };
    const first = await run("?page=1&per_page=200");
    expect(first.body.data).toHaveLength(200);
    expect(first.body.data[0].id).toBe("att-0");
    expect(first.body.info.more_records).toBe(true);
    expect(first.calls).toBeLessThanOrEqual(3);
    expectWindowArgs(seen, id, [1, 2]);
    const last = await run("?page=25&per_page=200");
    expect(last.body.data).toHaveLength(200);
    expect(last.body.data[199].id).toBe("att-4999");
    expect(last.body.info.more_records).toBe(false);
    expect(last.calls).toBeLessThanOrEqual(3);
    expectWindowArgs(seen, id, [49, 50]);
  });

  it("returns 200 with empty data when the whole window is not ready but more rows exist", async () => {
    const deps = setup();
    const id = await lead(deps);
    const all = Array.from({ length: 3 }, (_, i) => ({
      id: `att-${i}`,
      fields: { File_Name: `f${i}.pdf`, Size: 1, $type: "file", Created_Time: "t" },
    })) as unknown as RecordData[];
    const realList = deps.records.list.bind(deps.records);
    deps.records.list = (async (module: string, query: { page?: number; perPage?: number }) =>
      module !== "Attachments"
        ? realList(module, query as never)
        : { records: all, moreRecords: false }) as never;
    deps.lifecycle.isReady = () => false;
    const res = await call(
      deps,
      { module: "Leads", recordId: id },
      { query: "?page=1&per_page=2" },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([]);
    expect(body.info).toEqual({ page: 1, per_page: 2, count: 0, total: 0, more_records: true });
  });

  it("accepts every supported parent module", async () => {
    const deps = setup();
    for (const module of ATTACHMENT_PARENT_MODULES) {
      const res = await call(deps, { module, recordId: randomUUID() });
      expect(res.status, module).toBe(404); // reaches the parent lookup, not module rejection
    }
    expect(ATTACHMENT_PARENT_MODULES).toContain("Leads");
  });

  it("rejects invalid upload batch header and unsupported methods", async () => {
    const deps = setup();
    const id = await lead(deps);
    const badBatch = await post(deps, id, form({ file: pdf() }), "invalid-uuid");
    expect(badBatch.status).toBe(400);
    expect((await badBatch.json()).code).toBe("INVALID_DATA");

    const unsupported = await call(deps, { module: "Leads", recordId: id }, { method: "PUT" });
    expect(unsupported.status).toBe(405);
  });

  it("hides pending attachments from the list and the download until published", async () => {
    const deps = setup();
    const id = await lead(deps);
    const pending = await deps.records.create(
      "Attachments",
      {
        File_Name: "staged.pdf",
        Size: "10",
        Parent_Id: { module: "Leads", id },
        $type: "file",
      },
      { attachedFile: true },
    );
    const parent = { module: "Leads", recordId: id };
    expect(deps.lifecycle.isReady(pending.id)).toBe(false);
    expect((await call(deps, parent)).status).toBe(204);
    expect((await call(deps, { ...parent, attachmentId: pending.id })).status).toBe(404);
    deps.lifecycle.publish(pending.id, {
      storageKey: pending.id,
      checksum: "x",
      mediaType: "application/pdf",
    });
    const listed = await (await call(deps, parent)).json();
    expect(listed.info.count).toBe(1);
    expect(listed.data[0].id).toBe(pending.id);
  });

  it("serves the download with the recorded media type", async () => {
    const deps = setup();
    const id = await lead(deps);
    const created = await post(deps, id, form({ file: pdf() }));
    const attachmentId = (await created.json()).data[0].details.id;
    const response = await call(deps, { module: "Leads", recordId: id, attachmentId });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(deps.lifecycle.mediaType(attachmentId));
  });

  it("hides uploads while blob-store staging is in progress until published", async () => {
    const deps = setup();
    const id = await lead(deps);
    const originalStage = deps.blobs.stage.bind(deps.blobs);
    let capturedId: string | null = null;
    let releaseStage!: () => void;
    const stageEntered = new Promise<void>((resolve) => {
      deps.blobs.stage = async (key, stream, options, meta) => {
        capturedId = key.attachmentId;
        resolve();
        await new Promise<void>((r) => {
          releaseStage = r;
        });
        return originalStage(key, stream, options, meta);
      };
    });

    const uploadPromise = post(deps, id, form({ file: pdf() }));
    await stageEntered;

    const parent = { module: "Leads", recordId: id };
    expect(capturedId).toBeTruthy();
    const stagedId = String(capturedId);
    expect(deps.lifecycle.isReady(stagedId)).toBe(false);
    expect((await call(deps, parent)).status).toBe(204);
    expect((await call(deps, { ...parent, attachmentId: stagedId })).status).toBe(404);

    releaseStage();
    const created = await uploadPromise;
    expect(created.status).toBe(201);
    expect(deps.lifecycle.isReady(stagedId)).toBe(true);

    const listed = await (await call(deps, parent)).json();
    expect(listed.info.count).toBe(1);
    expect(listed.data[0].id).toBe(stagedId);
  });

  it("validates attachment link URL and stores normalised https URL", async () => {
    const deps = setup();
    const id = await lead(deps);

    // 2,049-character URL
    const tooLong = `https://example.com/${"a".repeat(2049 - "https://example.com/".length)}`;
    expect(tooLong.length).toBe(2049);

    const badUrls = [
      "javascript:alert(1)",
      "data:text/html,evil",
      "/relative/path",
      "ftp://example.test/file",
      tooLong,
    ];

    for (const bad of badUrls) {
      const response = await post(deps, id, form({ attachmentUrl: bad }));
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.code).toBe("INVALID_DATA");
      expect(payload.details?.fields?.attachmentUrl).toBeDefined();
    }
    // Nothing stored
    expect((await call(deps, { module: "Leads", recordId: id })).status).toBe(204);

    // Valid https URL with leading/trailing whitespace stored normalised
    const valid = await post(
      deps,
      id,
      form({ attachmentUrl: "  https://example.test/doc?foo=bar  " }),
    );
    expect(valid.status).toBe(201);
    const validPayload = await valid.json();
    expect(validPayload.data[0].details.File_Name).toBe("https://example.test/doc?foo=bar");
    expect(validPayload.data[0].details.$type).toBe("link");

    const listed = await (await call(deps, { module: "Leads", recordId: id })).json();
    expect(listed.data.length).toBe(1);
    expect(listed.data[0]).toMatchObject({
      File_Name: "https://example.test/doc?foo=bar",
      $type: "link",
      $link_url: "https://example.test/doc?foo=bar",
    });
  });

  it("rejects oversize body with honest Content-Length without calling formData", async () => {
    const deps = setup();
    const id = await lead(deps);

    const stream = new ReadableStream<Uint8Array>();
    const getReaderSpy = vi.spyOn(stream, "getReader");

    const request = new Request("http://localhost/crm/v2.2/x", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=----boundary",
        "content-length": String(100_000_000 + 64 * 1024 + 1),
      },
      body: stream,
      // @ts-expect-error duplex is required in node runtime when body is stream
      duplex: "half",
    });
    const formDataSpy = vi.spyOn(request, "formData");

    const response = await handleAttachmentRequest(
      deps,
      { module: "Leads", recordId: id },
      request,
    );
    expect(response.status).toBe(413);
    expect((await response.json()).code).toBe("LIMIT_EXCEEDED");
    expect(formDataSpy).not.toHaveBeenCalled();
    expect(getReaderSpy).not.toHaveBeenCalled();
  });

  it("rejects oversize body with no/false Content-Length via the stream counter", async () => {
    const deps = setup();
    const id = await lead(deps);

    // Note kind has 20 MB budget (20_000_000 + 64 * 1024 = 20_065_536 bytes)
    const note = await deps.records.create("Notes", {
      Parent_Id: { module: "Leads", id },
      Note_Content: "Body",
    });

    for (const falseContentLength of [null, "100"]) {
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          // Stream chunks of 1 MiB each; will abort around 21 chunks
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      });

      const headers: Record<string, string> = {
        "content-type": "multipart/form-data; boundary=----boundary",
      };
      if (falseContentLength !== null) {
        headers["content-length"] = falseContentLength;
      }

      const request = new Request("http://localhost/crm/v2.2/x", {
        method: "POST",
        headers,
        body: stream,
        // @ts-expect-error duplex is required in node runtime when body is stream
        duplex: "half",
      });

      const response = await handleAttachmentRequest(
        deps,
        { module: "Notes", recordId: note.id },
        request,
      );
      expect(response.status).toBe(413);
      expect((await response.json()).code).toBe("LIMIT_EXCEEDED");
      expect(cancelled).toBe(true);
    }
  });
});
