import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGroup, listRoles } from "../access";
import { LocalDiskBlobStore } from "../attachments/local-disk-blob-store";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { requireOrgContext } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, addTestMember, createTestOrganization } from "../testing";
import type { DesignDefinition, TemplateDefinition } from "./model";
import { standardDefinition } from "./ready";
import { InventoryTemplateStore } from "./service";
import { testPng } from "./testing";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "inventory-templates-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const storeOf = (ctx: OrgContext) => new InventoryTemplateStore(ctx, new LocalDiskBlobStore(root));
const files = async () =>
  (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .length;
const draft = (name = "Teklifim") => ({
  module: "Quotes",
  name,
  definition: standardDefinition("Quotes"),
});
const withImage = (imageId: string): DesignDefinition => ({
  ...standardDefinition("Quotes"),
  body: [
    {
      id: "i",
      type: "image",
      align: "left",
      background: "",
      space: "none",
      imageId,
      alt: "",
      width: 100,
    },
  ],
});
const picture = (name = "a.png", bytes = testPng()) => ({
  body: new Blob([bytes]).stream() as ReadableStream<Uint8Array>,
  fileName: name,
  mediaType: "image/png",
});

describe("inventory templates", () => {
  it("has one ready template for each kind of document, and a deleted one does not return", async () => {
    const { ctx } = await createTestOrganization();
    const store = storeOf(ctx);
    const ready = await store.list();
    expect(ready.map(({ module, isReady }) => [module, isReady]).sort()).toEqual([
      ["Invoices", true],
      ["Purchase_Orders", true],
      ["Quotes", true],
      ["Sales_Orders", true],
    ]);
    const quote = ready.find(({ module }) => module === "Quotes");
    expect((await store.get(quote?.id ?? "")).definition).toEqual(standardDefinition("Quotes"));
    await store.delete(quote?.id ?? "");
    expect(await storeOf(ctx).list()).toHaveLength(3);
    // Printing goes on without any template.
    expect(await store.forPrinting("Quotes", "l", null)).toMatchObject({ id: null });
  });

  it("cleans, stores, copies and refuses a change made from an older state", async () => {
    const { ctx } = await createTestOrganization();
    const store = storeOf(ctx);
    const made = await store.create({
      module: "Quotes",
      name: " Kısa\nad ",
      definition: {
        kind: "html",
        page: standardDefinition("Quotes").page,
        numbers: false,
        html: '<p onclick="x()">Selam</p><script>x()</script><img src="http://10.0.0.1/a.png">',
      },
    });
    expect(made).toMatchObject({ name: "Kısa ad", visibility: "private", revision: 1 });
    expect(made.definition).toMatchObject({ html: "<p>Selam</p>" });
    const saved = await store.update(made.id, { definition: made.definition, revision: 1 });
    expect(saved.revision).toBe(2);
    await expect(
      store.update(made.id, { definition: made.definition, revision: 1 }),
    ).rejects.toThrow(ConflictError);
    expect(await store.clone(made.id, "Kopya")).toMatchObject({ name: "Kopya", revision: 1 });
    await expect(store.create({ ...draft(), module: "Leads" })).rejects.toThrow(ValidationError);
    const products = (columns: unknown) => ({
      ...draft(),
      definition: {
        ...standardDefinition("Quotes"),
        body: standardDefinition("Quotes").body.map((block) =>
          block.type === "products" ? { ...block, columns } : block,
        ),
      },
    });
    await expect(store.create(products([{ field: "Total", text: "" }]))).rejects.toThrow(
      ValidationError,
    );
  });

  it("shows and changes a template only for whom it is shared with", async () => {
    const { ctx } = await createTestOrganization();
    const foreign = await createTestOrganization();
    const role = (await listRoles(ctx))[0];
    const byRole = await addAccessTestMember(ctx, { profile: "standard", role: role?.name });
    const member = await addTestMember(ctx, "member");
    const store = storeOf(ctx);
    const { id } = await store.create(draft());
    // A request reads the groups of its person anew.
    const sees = async (who: { headers: Headers; ctx: OrgContext }) =>
      (await storeOf(await requireOrgContext(who.headers, who.ctx.orgSlug)).list()).some(
        (template) => template.id === id,
      );

    expect(await sees(member)).toBe(false);
    await expect(storeOf(member.ctx).get(id)).rejects.toThrow(NotFoundError);
    await store.setSharing(id, {
      visibility: "shared",
      shares: [{ type: "user", id: member.ctx.userId }],
    });
    expect([await sees(member), await sees(byRole)]).toEqual([true, false]);
    await store.setSharing(id, {
      visibility: "shared",
      shares: [{ type: "role", id: role?.id ?? "" }],
    });
    expect(await sees(byRole)).toBe(true);
    const group = await createGroup(ctx, {
      name: "Satış",
      members: [{ kind: "user", id: member.ctx.userId }],
    });
    await store.setSharing(id, {
      visibility: "shared",
      shares: [{ type: "group", id: group.id }],
    });
    expect([await sees(member), await sees(byRole)]).toEqual([true, false]);
    // Seeing is not changing, and a profile without the permission changes nothing at all.
    await expect(storeOf(member.ctx).update(id, { name: "x" })).rejects.toThrow(ForbiddenError);
    await expect(storeOf(member.ctx).create(draft())).rejects.toThrow(ForbiddenError);
    await store.setSharing(id, { visibility: "public" });
    expect([
      await sees(byRole),
      await sees({ headers: foreign.admin.headers, ctx: foreign.ctx }),
    ]).toEqual([true, false]);
    await expect(
      store.setSharing(id, {
        visibility: "shared",
        shares: [{ type: "user", id: foreign.ctx.userId }],
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("keeps a default that everybody can use, and prints with it", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const store = storeOf(ctx);
    const { id } = await store.create(draft());
    await expect(store.setDefault(id, "layout", true)).rejects.toThrow(ValidationError);
    await store.setSharing(id, { visibility: "public" });
    await store.setDefault(id, "layout", true);
    await expect(store.setSharing(id, { visibility: "private" })).rejects.toThrow(ValidationError);
    const printing = storeOf(member.ctx);
    expect((await printing.forPrinting("Quotes", "layout", null)).id).toBe(id);
    expect((await printing.forPrinting("Quotes", "other", null)).id).not.toBe(id);
    await expect(printing.forPrinting("Invoices", "layout", id)).rejects.toThrow(NotFoundError);
    await store.setDefault(id, "layout", false);
    expect((await printing.forPrinting("Quotes", "layout", null)).id).not.toBe(id);
  });

  it("keeps the images a template shows and deletes the others with their files", async () => {
    const { ctx } = await createTestOrganization();
    const foreign = await createTestOrganization();
    const store = storeOf(ctx);
    const { imageId } = await store.upload(picture(), "image");
    const made = await store.create({ ...draft(), definition: withImage(imageId) });
    expect(made.definition).toEqual(withImage(imageId));
    expect((await store.readImage(imageId))?.mediaType).toBe("image/png");
    expect(await storeOf(foreign.ctx).readImage(imageId)).toBeNull();
    // Somebody else's image cannot be taken by naming it.
    const taken = await storeOf(foreign.ctx).create({ ...draft(), definition: withImage(imageId) });
    expect((taken.definition as Extract<TemplateDefinition, { kind: "design" }>).body[0]).toEqual({
      ...withImage(imageId).body[0],
      imageId: null,
    });
    const copy = await store.clone(made.id, "Kopya");
    await store.delete(made.id);
    expect(await files()).toBe(1);
    await store.delete(copy.id);
    expect(await files()).toBe(0);
  });

  it("refuses images that cannot be printed and keeps one logo", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const store = storeOf(ctx);
    const broken = testPng();
    broken.fill(7, 45, 60);
    await expect(store.upload(picture("a.png", broken), "image")).rejects.toMatchObject({
      code: "malformed",
    });
    await expect(
      store.upload(picture("a.png", testPng(60_000, 60_000)), "image"),
    ).rejects.toMatchObject({ code: "malformed" });
    await expect(store.upload(picture("a.gif"), "image")).rejects.toMatchObject({
      code: "type_not_allowed",
    });
    expect(await files()).toBe(0);
    await store.upload(picture("bir.png"), "logo");
    await store.upload(picture("iki.png"), "logo");
    expect(await files()).toBe(1);
    expect((await storeOf(member.ctx).readImage("logo"))?.name).toBe("iki.png");
    await expect(storeOf(member.ctx).removeLogo()).rejects.toThrow(ForbiddenError);
    await store.removeLogo();
    expect(await store.readImage("logo")).toBeNull();
  });

  it("keeps the templates of a deleted folder", async () => {
    const { ctx } = await createTestOrganization();
    const store = storeOf(ctx);
    const folder = await store.createFolder("Satış");
    await expect(store.createFolder("satış")).rejects.toThrow(ConflictError);
    const { id } = await store.create({ ...draft(), folderId: folder.id });
    await store.setFavorite(id, true);
    await store.deleteFolder(folder.id);
    expect(await store.get(id)).toMatchObject({ folderId: null, isFavorite: true, revision: 1 });
  });
});
