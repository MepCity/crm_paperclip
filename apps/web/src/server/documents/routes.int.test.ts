import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const routes = path.resolve(__dirname, "../../app/crm/v2.2");
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\n";

let dir: string;
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let foreign: Awaited<ReturnType<typeof createTestOrganization>>;
let member: Awaited<ReturnType<typeof addAccessTestMember>>;
let disabled: Awaited<ReturnType<typeof addAccessTestMember>>;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "documents-http-"));
  vi.stubEnv("MEP_ATTACHMENTS_DIR", dir);
  org = await createTestOrganization();
  foreign = await createTestOrganization();
  member = await addAccessTestMember(org.ctx, { profile: "standard" });
  const standard = (await listProfiles(org.ctx)).find((p) => p.kind === "standard");
  const clone = await cloneProfile(org.ctx, {
    sourceProfileId: standard?.id as string,
    name: "No documents",
  });
  await updateProfile(org.ctx, {
    profileId: clone.id,
    permissions: {
      ...clone.permissions,
      features: {
        ...clone.permissions.features,
        documents: {
          view: false,
          createTeamFolder: false,
          associateTeamFolder: false,
          editTeamFolder: false,
        },
      },
    },
  });
  disabled = await addAccessTestMember(org.ctx, { profile: clone.id });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

type As = { headers: Headers; ctx: { orgSlug: string } };
const admin = (): As => ({ headers: org.admin.headers, ctx: org.ctx });
const outsider = (): As => ({ headers: foreign.admin.headers, ctx: foreign.ctx });
type Options = {
  query?: string;
  json?: unknown;
  file?: { name: string; body: string; type?: string };
  form?: FormData;
  /** Raw upload body with its declared length. */
  upload?: { body: ReadableStream<Uint8Array>; length?: number };
  origin?: string;
};

/** Calls the route file at `key` with `[param]` parts filled from `params`. */
async function call(
  as: As,
  method: string,
  key: string,
  params: Record<string, string> = {},
  options: Options = {},
) {
  const route = await import(/* @vite-ignore */ path.join(routes, key, "route.ts"));
  const headers = new Headers(as.headers);
  headers.set("X-CRM-ORG", as.ctx.orgSlug);
  headers.set("Origin", options.origin ?? origin);
  let body: BodyInit | undefined = options.form;
  if (options.json !== undefined) body = JSON.stringify(options.json);
  if (options.file) {
    headers.set("X-File-Name", encodeURIComponent(options.file.name));
    if (options.file.type) headers.set("Content-Type", options.file.type);
    body = new Blob([options.file.body]).stream();
  }
  if (options.upload) {
    headers.set("X-File-Name", "big.pdf");
    if (options.upload.length) headers.set("Content-Length", String(options.upload.length));
    body = options.upload.body;
  }
  return (await route[method](
    new Request(`${origin}/crm/v2.2/x${options.query ?? ""}`, {
      method,
      headers,
      body,
      duplex: "half",
    } as RequestInit),
    { params: Promise.resolve(params) },
  )) as Response;
}

async function data<T = Record<string, unknown>>(response: Response): Promise<T[]> {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  return body.data as T[];
}

async function newFolder(as: As, name: string, parentId: string | null = null): Promise<string> {
  const [folder] = await data<{ id: string }>(
    await call(as, "POST", "documents/folders", {}, { json: { name, parentId } }),
  );
  return folder?.id as string;
}

async function newFile(as: As, folderId: string, name = "Teklif “özel”.pdf"): Promise<string> {
  const [file] = await data<{ id: string }>(
    await call(
      as,
      "POST",
      "documents/folders/[folderId]/files",
      { folderId },
      { file: { name, body: PDF, type: "application/pdf" } },
    ),
  );
  return file?.id as string;
}

describe("documents routes", () => {
  it("stores an upload and serves it only as a download", async () => {
    const folderId = await newFolder(admin(), "Projects");
    const itemId = await newFile(admin(), folderId);
    const response = await call(admin(), "GET", "documents/items/[itemId]/content", { itemId });
    expect(await response.text()).toBe(PDF);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment; filename="[ -~]+"; /);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("refuses files a browser could run, with a reason", async () => {
    const folderId = await newFolder(admin(), "Refused");
    for (const [name, type] of [
      ["page.html", "text/html"],
      ["drawing.svg", "image/svg+xml"],
      ["page.pdf", "application/pdf"],
    ] as const) {
      const response = await call(
        admin(),
        "POST",
        "documents/folders/[folderId]/files",
        { folderId },
        { file: { name, type, body: "<svg onload='alert(1)'/>" } },
      );
      expect(response.status).toBe(400);
      expect((await response.json()).details.fields.file).toHaveLength(1);
    }
    expect(
      await data(await call(admin(), "GET", "documents/folders/[folderId]/items", { folderId })),
    ).toEqual([]);
  });

  it("gives a colleague, another organization and a missing id the same 404", async () => {
    const folderId = await newFolder(admin(), "Closed");
    const itemId = await newFile(admin(), folderId);
    const gone = "00000000-0000-7000-8000-000000000000";
    const probes: [string, string, Options?][] = [
      ["GET", "documents/items/[itemId]"],
      ["PATCH", "documents/items/[itemId]", { json: { name: "x" } }],
      ["DELETE", "documents/items/[itemId]"],
      ["DELETE", "documents/items/[itemId]", { query: "?permanent=true" }],
      ["GET", "documents/items/[itemId]/details"],
      ["GET", "documents/items/[itemId]/content"],
      ["POST", "documents/items/[itemId]/restore"],
      ["GET", "documents/items/[itemId]/versions"],
      ["POST", "documents/items/[itemId]/versions", { file: { name: "a.pdf", body: PDF } }],
      ["GET", "documents/items/[itemId]/shares"],
      ["PUT", "documents/items/[itemId]/shares", { json: { shares: [] } }],
      ["POST", "documents/items/[itemId]/versions/[versionId]/restore"],
      ["GET", "documents/folders/[folderId]/items"],
      ["POST", "documents/folders/[folderId]/files", { file: { name: "a.pdf", body: PDF } }],
    ];
    for (const as of [member, outsider()]) {
      for (const [method, key, options] of probes) {
        const real = await call(as, method, key, { itemId, folderId, versionId: gone }, options);
        const absent = await call(
          as,
          method,
          key,
          { itemId: gone, folderId: gone, versionId: gone },
          options,
        );
        expect(real.status, `${method} ${key}`).toBe(404);
        expect(await real.json()).toEqual(await absent.json());
      }
      expect(
        await data(await call(as, "GET", "documents/search", {}, { query: "?q=Teklif" })),
      ).toEqual([]);
    }
  });

  it("opens a shared folder for reading, then for editing", async () => {
    const folderId = await newFolder(admin(), "Shared");
    const itemId = await newFile(admin(), folderId);
    const share = (level: string) =>
      call(
        admin(),
        "PUT",
        "documents/items/[itemId]/shares",
        { itemId: folderId },
        { json: { shares: [{ type: "user", id: member.ctx.userId, level }] } },
      );
    expect((await share("view")).status).toBe(200);
    expect((await call(member, "GET", "documents/items/[itemId]/content", { itemId })).status).toBe(
      200,
    );
    const rename = () =>
      call(member, "PATCH", "documents/items/[itemId]", { itemId }, { json: { name: "Yeni" } });
    expect((await rename()).status).toBe(403);
    await share("edit");
    expect((await data<{ name: string }>(await rename()))[0]?.name).toBe("Yeni.pdf");
  });

  it("closes every route to a profile without Documents, and to another origin", async () => {
    for (const key of ["folders", "search", "trash", "share_targets"]) {
      expect((await call(disabled, "GET", `documents/${key}`)).status).toBe(403);
    }
    const foreignPost = await call(
      admin(),
      "POST",
      "documents/folders",
      {},
      { json: { name: "x" }, origin: "https://evil.example" },
    );
    expect(foreignPost.status).toBe(403);
  });

  it("attaches a copy to a record and shows the record's files to its owner", async () => {
    const records = createFixtureRecordService(org.ctx);
    const lead = await records.create("Leads", { Last_Name: "Yılmaz", Company: "Acme" });
    const params = { module: "Leads", recordId: lead.id };
    const folderId = await newFolder(admin(), "Library");
    const itemId = await newFile(admin(), folderId, "Library.pdf");
    const attach = (as: As, id: string) => {
      const form = new FormData();
      form.set("documentId", id);
      return call(as, "POST", "[module]/[recordId]/Attachments", params, { form });
    };
    expect((await attach(admin(), itemId)).status).toBe(201);
    expect((await attach(admin(), "00000000-0000-7000-8000-000000000000")).status).toBe(404);

    // The record keeps its copy when the document is deleted for good.
    await call(admin(), "DELETE", "documents/items/[itemId]", { itemId });
    await call(
      admin(),
      "DELETE",
      "documents/items/[itemId]",
      { itemId },
      { query: "?permanent=true" },
    );
    const [attachment] = await data<{ id: string; File_Name: string }>(
      await call(admin(), "GET", "[module]/[recordId]/Attachments", params),
    );
    expect(attachment?.File_Name).toBe("Library.pdf");
    const bytes = await call(admin(), "GET", "[module]/[recordId]/Attachments/[attachmentId]", {
      ...params,
      attachmentId: attachment?.id as string,
    });
    expect(await bytes.text()).toBe(PDF);

    const list = async (as: As, id: string) =>
      data<{ id: string; name: string; kind: string; attachment?: unknown }>(
        await call(as, "GET", "documents/folders/[folderId]/items", { folderId: id }),
      );
    const alwaysShown = ["Accounts", "Activities", "Calls", "Contacts", "Deals"];
    expect((await list(admin(), "my")).map((i) => i.name).sort()).toEqual(
      [...alwaysShown, "Leads"].sort(),
    );
    const [folder] = await list(admin(), "my-Leads");
    expect(folder?.name).toBe("Yılmaz");
    const [attachmentsFolder] = await list(admin(), folder?.id as string);
    expect(attachmentsFolder).toMatchObject({ name: "Attachments", kind: "folder" });
    const [file] = await list(admin(), attachmentsFolder?.id as string);
    expect(file).toMatchObject({
      name: "Library.pdf",
      attachment: { ...params, attachmentId: attachment?.id },
    });
    expect((await list(member, "my")).map((i) => i.name).sort()).toEqual(alwaysShown);
    expect(
      (
        await call(member, "GET", "documents/items/[itemId]/details", {
          itemId: file?.id as string,
        })
      ).status,
    ).toBe(404);

    // The folder follows the record to its new owner.
    await records.changeOwner("Leads", [lead.id], member.ctx.userId);
    expect((await list(admin(), "my")).map((i) => i.name).sort()).toEqual(alwaysShown);
    expect((await list(member, "my")).map((i) => i.name).sort()).toEqual(
      [...alwaysShown, "Leads"].sort(),
    );
  });
});

it("refuses a file over 100 MB with a clear message, before reading it when its size is known", async () => {
  const folderId = await newFolder(admin(), "Limit");
  const chunk = new Uint8Array(1_000_000);
  chunk.set(new TextEncoder().encode(PDF));
  let sent = 0;
  const endless = () =>
    new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          sent += 1;
          controller.enqueue(chunk);
        },
      },
      { highWaterMark: 0 },
    );
  const send = (length?: number) =>
    call(
      admin(),
      "POST",
      "documents/folders/[folderId]/files",
      { folderId },
      {
        upload: { body: endless(), length },
      },
    );
  const declared = await send(100_000_001);
  expect(declared.status).toBe(400);
  expect(JSON.stringify(await declared.json())).toContain("The file is larger than 100 MB.");
  expect(sent).toBe(0);
  const undeclared = await send();
  expect(undeclared.status).toBe(400);
  expect(JSON.stringify(await undeclared.json())).toContain("The file is larger than 100 MB.");
  // One piece past the limit, then it stops.
  expect(sent).toBe(101);
});
