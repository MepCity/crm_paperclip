import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listRoles } from "../access";
import { LocalDiskBlobStore } from "../attachments/local-disk-blob-store";
import { createCadenceService } from "../cadences";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, addTestMember, createTestOrganization } from "../testing";
import { MailDraftStore } from "./drafts";
import { EmailTemplateStore } from "./templates";

const template = {
  module: "Leads",
  name: "Hoş geldiniz",
  subject: "Merhaba",
  bodyHtml: "<p>Selam</p>",
};
/** Without the template every organization starts with. */
const ownOf = async (store: EmailTemplateStore) =>
  (await store.list()).filter(({ name }) => name !== "Big Deal Alert");
const missing = "00000000-0000-7000-8000-000000000000";

describe("email templates", () => {
  it("gives a new organization one ready template for deals", async () => {
    const { ctx } = await createTestOrganization();
    expect(await new EmailTemplateStore(ctx).list()).toMatchObject([
      { name: "Big Deal Alert", module: "Deals", status: "active", visibility: "public" },
    ]);
  });

  it("stores, edits, clones and deletes a template", async () => {
    const { ctx } = await createTestOrganization();
    const store = new EmailTemplateStore(ctx);
    const created = await store.create({
      ...template,
      bodyHtml: '<p onclick="x()">Selam</p><script>x()</script>',
    });
    expect(created).toMatchObject({
      name: "Hoş geldiniz",
      bodyHtml: "<p>Selam</p>",
      status: "active",
      visibility: "private",
      isMine: true,
      lastUsedAt: null,
    });
    await store.update(created.id, { subject: "Yeni\r\nkonu" });
    const later = new EmailTemplateStore(ctx);
    expect(await later.get(created.id)).toMatchObject({
      subject: "Yeni konu",
      name: "Hoş geldiniz",
      bodyHtml: "<p>Selam</p>",
    });
    const copy = await later.clone(created.id, "Kopya");
    expect(copy).toMatchObject({ name: "Kopya", subject: "Yeni konu", visibility: "private" });
    await later.delete(created.id);
    expect((await ownOf(later)).map((row) => row.id)).toEqual([copy.id]);
    await expect(later.get(created.id)).rejects.toThrow(NotFoundError);
    await expect(store.create({ ...template, name: "  " })).rejects.toThrow(ValidationError);
    await expect(store.create({ ...template, module: "Secrets" })).rejects.toThrow(ValidationError);
  });

  it("marks a template that a cadence uses, also after publishing, until the step is removed", async () => {
    const { ctx } = await createTestOrganization();
    const foreign = await createTestOrganization();
    const store = new EmailTemplateStore(ctx);
    const used = await store.create(template);
    await store.create({ ...template, name: "Diğer" });
    const cadences = createCadenceService();
    const associated = async () =>
      (await store.list()).filter((row) => row.isAssociated).map((row) => row.id);
    const step = {
      id: "s1",
      kind: "email" as const,
      delay: { amount: 0, unit: "days" as const },
      templateId: used.id,
    };
    const other = await cadences.createCadence(foreign.ctx, { name: "A", module: "Leads" });
    await cadences.updateCadenceDraft(foreign.ctx, other.id, { steps: [step] });
    const cadence = await cadences.createCadence(ctx, { name: "A", module: "Leads" });
    expect(await associated()).toEqual([]);
    await cadences.updateCadenceDraft(ctx, cadence.id, { steps: [step] });
    expect(await associated()).toEqual([used.id]);
    await cadences.publish(ctx, cadence.id);
    expect((await store.get(used.id)).isAssociated).toBe(true);
    await cadences.updateCadenceDraft(ctx, cadence.id, {
      steps: [{ id: "s2", kind: "call", delay: step.delay, subject: "Ara", callType: "Outbound" }],
    });
    await cadences.publish(ctx, cadence.id);
    expect(await associated()).toEqual([]);
  });

  it("shows a template to its creator, the people and roles it is shared with, or everyone", async () => {
    const { ctx } = await createTestOrganization();
    const foreign = await createTestOrganization();
    const role = (await listRoles(ctx))[0];
    const roleMember = await addAccessTestMember(ctx, { profile: "standard", role: role?.name });
    const member = await addTestMember(ctx, "member");
    const store = new EmailTemplateStore(ctx);
    const { id } = await store.create(template);
    const sees = async (who: OrgContext) => (await ownOf(new EmailTemplateStore(who))).length === 1;

    expect(await sees(member.ctx)).toBe(false);
    const hidden = await new EmailTemplateStore(member.ctx).get(id).catch((e: unknown) => e);
    const absent = await new EmailTemplateStore(member.ctx).get(missing).catch((e: unknown) => e);
    expect(hidden).toEqual(absent);

    await store.setSharing(id, {
      visibility: "shared",
      shares: [{ type: "user", id: member.ctx.userId }],
    });
    expect([await sees(member.ctx), await sees(roleMember.ctx)]).toEqual([true, false]);
    await store.setSharing(id, {
      visibility: "shared",
      shares: [{ type: "role", id: role?.id as string }],
    });
    expect(await sees(roleMember.ctx)).toBe(true);
    await store.setSharing(id, { visibility: "public" });
    expect([await sees(member.ctx), await sees(foreign.ctx)]).toEqual([true, false]);
    await expect(new EmailTemplateStore(foreign.ctx).delete(id)).rejects.toThrow(NotFoundError);

    await store.update(id, { status: "draft" });
    expect([await sees(ctx), await sees(member.ctx)]).toEqual([true, false]);
    await expect(
      store.setSharing(id, { visibility: "shared", shares: [{ type: "user", id: missing }] }),
    ).rejects.toThrow(ValidationError);
    expect((await store.getSharing(id)).visibility).toBe("public");
  });

  it("keeps favorites per person and templates when their folder goes", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const store = new EmailTemplateStore(ctx);
    const other = new EmailTemplateStore(member.ctx);
    const folder = await store.createFolder("Satış");
    await expect(store.createFolder("satış")).rejects.toThrow(ConflictError);
    const { id } = await store.create({ ...template, folderId: folder.id });
    expect(await other.listFolders()).toEqual([]);
    await store.setSharing(id, { visibility: "public" });
    expect(await other.listFolders()).toEqual([{ ...folder, isMine: false }]);
    await expect(other.deleteFolder(folder.id)).rejects.toThrow(NotFoundError);

    await other.setFavorite(id, true);
    await other.setFavorite(id, true);
    expect([(await other.get(id)).isFavorite, (await store.get(id)).isFavorite]).toEqual([
      true,
      false,
    ]);
    await store.renameFolder(folder.id, "Teklif");
    await store.deleteFolder(folder.id);
    expect((await store.get(id)).folderId).toBeNull();
    expect(await store.listFolders()).toEqual([]);
  });
});

describe("mail drafts", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drafts-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const store = (ctx: OrgContext) =>
    new MailDraftStore(ctx, {
      blobs: new LocalDiskBlobStore(dir),
      assertRecord: async (_module, id) => {
        if (id === "hidden") throw new NotFoundError();
      },
    });
  const file = (content: string, fileName = "ek.txt") => ({
    fileName,
    size: Buffer.byteLength(content),
    body: new Blob([content]).stream() as ReadableStream<Uint8Array>,
  });
  const onDisk = async () =>
    (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).length;

  it("saves again under the same id, reopens and discards with its files", async () => {
    const { ctx } = await createTestOrganization();
    const id = crypto.randomUUID();
    const record = { module: "Leads", id: "42" };
    await store(ctx).save(id, { to: "a@", bodyHtml: "<p>Yarım</p><script>x()</script>", record });
    await store(ctx).save(id, { to: "a@b.co", subject: "Şantiye", bodyHtml: "<p>Tam</p>" });
    const attached = await store(ctx).addAttachment(id, file("içerik"));
    expect(await store(ctx).get(id)).toMatchObject({
      to: "a@b.co",
      subject: "Şantiye",
      bodyHtml: "<p>Tam</p>",
      record,
      attachments: [{ id: attached.id, name: "ek.txt", size: 7 }],
    });
    expect((await store(ctx).list(record)).map((d) => [d.id, d.attachmentCount])).toEqual([
      [id, 1],
    ]);
    expect(await store(ctx).list({ module: "Leads", id: "43" })).toEqual([]);
    const read = await store(ctx).readAttachment(id, attached.id);
    expect(await new Response(read.body).text()).toBe("içerik");
    await store(ctx).discard(id);
    expect(await store(ctx).list()).toEqual([]);
    expect(await onDisk()).toBe(0);
  });

  it("does not exist for anyone but its author", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "admin");
    const id = crypto.randomUUID();
    await store(ctx).save(id, { subject: "Gizli" });
    const other = store(member.ctx);
    expect(await other.list()).toEqual([]);
    const attempts = [
      () => other.get(id),
      () => other.save(id, { subject: "Değişti" }),
      () => other.addAttachment(id, file("x")),
      () => other.discard(id),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(NotFoundError);
    expect((await store(ctx).get(id)).subject).toBe("Gizli");
    expect(await onDisk()).toBe(0);
  });

  it("refuses a record the author cannot open and files over the limit, leaving nothing", async () => {
    const { ctx } = await createTestOrganization();
    const id = crypto.randomUUID();
    await expect(
      store(ctx).save(id, { record: { module: "Leads", id: "hidden" } }),
    ).rejects.toThrow(NotFoundError);
    expect(await store(ctx).list()).toEqual([]);
    await store(ctx).save(id, {});
    await store(ctx).addAttachment(id, file("x".repeat(11 * 1024 * 1024)));
    await expect(store(ctx).addAttachment(id, file("x".repeat(11 * 1024 * 1024)))).rejects.toThrow(
      ValidationError,
    );
    expect((await store(ctx).get(id)).attachments).toHaveLength(1);
    expect(await onDisk()).toBe(1);
  });
});

describe("template files", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "template-files-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const png = (extra = 0) =>
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(extra + 8, 1),
    ]);
  const file = (bytes: Buffer | string, fileName: string) => ({
    fileName,
    size: Buffer.byteLength(bytes),
    body: new Blob([Buffer.from(bytes)]).stream() as ReadableStream<Uint8Array>,
  });
  const templates = (ctx: OrgContext) => new EmailTemplateStore(ctx, new LocalDiskBlobStore(dir));
  const drafts = (ctx: OrgContext) =>
    new MailDraftStore(ctx, { blobs: new LocalDiskBlobStore(dir), assertRecord: async () => {} });
  const onDisk = async () =>
    (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).length;
  const img = (id: string) => `<img src="cid:${id}" alt="">`;

  it("holds the images of the body and the chosen attachments, and nothing else", async () => {
    const { ctx } = await createTestOrganization();
    const store = templates(ctx);
    const logo = await store.upload(file(png(), "logo.png"), "image");
    const list = await store.upload(file("fiyat", "Fiyat listesi.txt"), "attachment");
    const saved = await store.create({
      ...template,
      bodyHtml: `<p>Selam</p>${img(logo.imageId)}${img(missing)}`,
      attachmentIds: [list.id],
    });
    // An image nobody uploaded is not kept.
    expect(saved.bodyHtml).toBe(`<p>Selam</p>${img(logo.imageId)}`);
    expect(saved.attachments).toEqual([{ id: list.id, name: "Fiyat listesi.txt", size: 5 }]);
    const opened = await store.readFile(list.id);
    expect(await new Response(opened.body).text()).toBe("fiyat");

    // A change of the name alone touches no file.
    expect((await store.update(saved.id, { name: "Yeni" })).attachments).toHaveLength(1);
    const copy = await store.clone(saved.id, "Kopya");
    expect(copy.attachments).toMatchObject([{ name: "Fiyat listesi.txt" }]);
    expect(copy.attachments[0]?.id).not.toBe(list.id);
    await store.delete(saved.id);
    expect(await onDisk()).toBe(2);
    expect(await store.readImage(logo.imageId)).toMatchObject({ mediaType: "image/png" });

    const emptied = await store.update(copy.id, { bodyHtml: "<p>x</p>", attachmentIds: [] });
    expect(emptied.attachments).toEqual([]);
    expect(await onDisk()).toBe(0);
    expect(await store.readImage(logo.imageId)).toBeNull();
  });

  it("refuses files that are not images, too large or of a type nobody may attach", async () => {
    const { ctx } = await createTestOrganization();
    const store = templates(ctx);
    await expect(store.upload(file("x", "a.txt"), "image")).rejects.toThrow();
    await expect(store.upload(file("<svg/>", "a.svg"), "image")).rejects.toThrow();
    await expect(store.upload(file("<script>", "a.png"), "image")).rejects.toThrow();
    await expect(store.upload(file("x", "a.exe"), "attachment")).rejects.toThrow();
    await expect(
      store.upload(file(png(3 * 1024 * 1024), "big.png"), "attachment"),
    ).rejects.toThrow();
    const two = [
      await store.upload(file("x".repeat(2 * 1024 * 1024), "a.txt"), "attachment"),
      await store.upload(file("x".repeat(2 * 1024 * 1024), "b.txt"), "attachment"),
    ].map((row) => row.id);
    await expect(store.create({ ...template, attachmentIds: two })).rejects.toThrow(
      ValidationError,
    );
    expect(await ownOf(store)).toEqual([]);
  });

  it("opens a file only for people who see its template", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const foreign = await createTestOrganization();
    const store = templates(ctx);
    const logo = await store.upload(file(png(), "logo.png"), "image");
    const list = await store.upload(file("x", "a.txt"), "attachment");
    // Another person cannot take an upload over by guessing its id.
    await expect(
      templates(member.ctx).create({ ...template, attachmentIds: [list.id] }),
    ).rejects.toThrow(ValidationError);
    const { id } = await store.create({
      ...template,
      bodyHtml: img(logo.imageId),
      attachmentIds: [list.id],
    });
    const stolen = await templates(member.ctx).create({ ...template, bodyHtml: img(logo.imageId) });
    expect(stolen.bodyHtml).toBe("");
    for (const who of [member.ctx, foreign.ctx]) {
      expect(await templates(who).readImage(logo.imageId)).toBeNull();
      await expect(templates(who).readFile(list.id)).rejects.toThrow(NotFoundError);
      const draftId = crypto.randomUUID();
      await drafts(who).save(draftId, { bodyHtml: img(logo.imageId) });
      await expect(drafts(who).addTemplateFiles(draftId, id)).rejects.toThrow(NotFoundError);
      expect(await drafts(who).readImage(logo.imageId)).toBeNull();
    }
    await store.setSharing(id, { visibility: "public" });
    expect(await templates(member.ctx).readImage(logo.imageId)).not.toBeNull();
    expect(await templates(foreign.ctx).readImage(logo.imageId)).toBeNull();
  });

  it("gives a draft its own copy that outlives the template", async () => {
    const { ctx } = await createTestOrganization();
    const store = templates(ctx);
    const logo = await store.upload(file(png(), "logo.png"), "image");
    const list = await store.upload(file("fiyat", "a.txt"), "attachment");
    const { id } = await store.create({
      ...template,
      bodyHtml: img(logo.imageId),
      attachmentIds: [list.id],
    });
    const draftId = crypto.randomUUID();
    await drafts(ctx).save(draftId, {});
    await drafts(ctx).addTemplateFiles(draftId, id);
    // Using it twice does not attach the file twice.
    expect(await drafts(ctx).addTemplateFiles(draftId, id)).toMatchObject([{ name: "a.txt" }]);
    await drafts(ctx).save(draftId, { bodyHtml: img(logo.imageId) });
    await store.delete(id);
    const draft = await drafts(ctx).get(draftId);
    expect(draft).toMatchObject({ bodyHtml: img(logo.imageId), attachments: [{ name: "a.txt" }] });
    expect((await drafts(ctx).list())[0]?.attachmentCount).toBe(1);
    expect(await drafts(ctx).readImage(logo.imageId)).not.toBeNull();
    await drafts(ctx).discard(draftId);
    expect(await onDisk()).toBe(0);
  });
});
