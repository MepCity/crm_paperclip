import { randomUUID } from "node:crypto";
import { getAccessSnapshot } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { beforeEach, expect, it, vi } from "vitest";
import { noteSettings } from "@/server/audit-log/record";
import {
  countTagRecordsAction,
  mutateTagCatalogueAction,
  readRecordTagsAction,
  readSelectionTagsAction,
  readTagCatalogueAction,
  removeRecordTagsAction,
  saveRecordTagsAction,
} from "./actions";

const session = vi.hoisted(() => ({
  ctx: {
    orgId: "",
    orgSlug: "synthetic",
    orgName: "Example",
    userId: "actor",
    role: "admin" as const,
  },
}));
vi.mock("@crm/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core")>()),
  userNameMap: vi.fn(async () => new Map([["actor", "Actor Person"]])),
}));
vi.mock("@crm/core/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@crm/core/access")>()),
  getAccessSnapshot: vi.fn(async () => ({ profileKind: "administrator" })),
}));
vi.mock("@/lib/session", () => ({ requireOrgContext: vi.fn(async () => session.ctx) }));
vi.mock("@/server/audit-log/record", () => ({ noteSettings: vi.fn(async () => {}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected fixture item");
  return value;
}

beforeEach(() => {
  session.ctx.orgId = randomUUID();
  vi.mocked(noteSettings).mockClear();
  vi.mocked(getAccessSnapshot).mockResolvedValue({
    profileKind: "administrator",
  } as Awaited<ReturnType<typeof getAccessSnapshot>>);
});

it.each(["Leads", "Contacts", "Accounts", "Deals", "Cases"])(
  "saves, reads and removes module-scoped %s memberships through the fixture service",
  async (module) => {
    const service = createFixtureRecordService(session.ctx);
    const view = required((await service.listViews(module))[0]);
    const record = required(
      (await service.list(module, { viewId: view.id, page: 1, perPage: 10 })).records[0],
    );
    const initial = await readRecordTagsAction("synthetic", module, record.id);
    expect(initial).toMatchObject({ status: "success", tags: [] });
    const saved = await saveRecordTagsAction("synthetic", module, record.id, [
      " Zebra ",
      "Alpha",
      "alpha",
    ]);
    expect(saved.status).toBe("success");
    if (saved.status !== "success") throw new Error("Save failed");
    expect(saved.tags.map((tag) => tag.name)).toEqual(["Alpha", "Zebra"]);
    expect(required(saved.tags[0]).color).toBeNull();
    expect(await readRecordTagsAction("synthetic", module, record.id)).toMatchObject({
      tags: saved.tags,
    });
    expect(
      await removeRecordTagsAction("synthetic", module, record.id, [required(saved.tags[0]).id]),
    ).toMatchObject({ status: "success", tags: [saved.tags[1]] });
  },
);

it("overwrites, lists and removes the tags of a selection", async () => {
  const service = createFixtureRecordService(session.ctx);
  const view = required((await service.listViews("Contacts"))[0]);
  const { records } = await service.list("Contacts", { viewId: view.id, page: 1, perPage: 10 });
  const ids = records.slice(0, 2).map(({ id }) => id);
  const [first, second] = [required(ids[0]), required(ids[1])];
  await saveRecordTagsAction("synthetic", "Contacts", first, ["Old", "Kept"]);
  await saveRecordTagsAction("synthetic", "Contacts", second, ["Other"]);
  const names = async () =>
    (await readSelectionTagsAction("synthetic", "Contacts", ids)).map(({ name }) => name);
  expect(await names()).toEqual(["Kept", "Old", "Other"]);
  expect(
    await saveRecordTagsAction("synthetic", "Contacts", first, ["Kept", "New"], true),
  ).toMatchObject({ status: "success", tags: [{ name: "Kept" }, { name: "New" }] });
  expect(await names()).toEqual(["Kept", "New", "Other"]);
  const all = (await readSelectionTagsAction("synthetic", "Contacts", ids)).map(({ id }) => id);
  // A tag the record does not carry is no reason to refuse the others.
  expect(await removeRecordTagsAction("synthetic", "Contacts", second, all)).toMatchObject({
    status: "success",
    tags: [],
  });
  expect(await names()).toEqual(["Kept", "New"]);
});

it("returns service field validation and checks a missing record before creating tags", async () => {
  const service = createFixtureRecordService(session.ctx);
  const record = required(
    (
      await service.list("Leads", {
        viewId: required((await service.listViews("Leads"))[0]).id,
        page: 1,
        perPage: 10,
      })
    ).records[0],
  );
  expect(
    await saveRecordTagsAction("synthetic", "Leads", record.id, ["x".repeat(51)]),
  ).toMatchObject({ status: "error", fieldErrors: { name: expect.any(Array) } });
  expect(await saveRecordTagsAction("synthetic", "Leads", "missing", ["Unused"])).toMatchObject({
    status: "error",
  });
  expect(await service.tags.listTags("Leads")).toEqual([]);
});

it("rejects locked-record writes without creating catalogue entries", async () => {
  const service = createFixtureRecordService(session.ctx);
  const view = required((await service.listViews("Leads"))[0]);
  const record = required(
    (await service.list("Leads", { viewId: view.id, page: 1, perPage: 100 })).records.find(
      (item) => item.fields.Locked__s === true,
    ),
  );
  expect(await saveRecordTagsAction("synthetic", "Leads", record.id, ["Blocked"])).toMatchObject({
    status: "error",
  });
  expect(await service.tags.listTags("Leads")).toEqual([]);
});

it("does not expose or remove another organization's tag", async () => {
  const original = createFixtureRecordService(session.ctx);
  const view = required((await original.listViews("Leads"))[0]);
  const record = required(
    (await original.list("Leads", { viewId: view.id, page: 1, perPage: 10 })).records[0],
  );
  const saved = await saveRecordTagsAction("synthetic", "Leads", record.id, ["Private"]);
  if (saved.status !== "success") throw new Error("Save failed");
  const tag = required(saved.tags[0]);
  session.ctx = { ...session.ctx, orgId: randomUUID() };
  expect(await readRecordTagsAction("synthetic", "Leads", record.id)).toMatchObject({
    status: "success",
    tags: [],
    catalogue: [],
  });
  expect(await removeRecordTagsAction("synthetic", "Leads", record.id, [tag.id])).toMatchObject({
    status: "error",
  });
  expect(await original.tags.listRecordTags("Leads", record.id)).toHaveLength(1);
});

it.each(["Leads", "Contacts", "Accounts", "Deals", "Cases"])(
  "manages %s catalogue and keeps record projections consistent",
  async (module) => {
    expect(await readTagCatalogueAction("synthetic", module)).toMatchObject({
      status: "success",
      tags: [],
      capacity: 100,
      canManage: true,
    });
    const created = await mutateTagCatalogueAction("synthetic", module, {
      kind: "create",
      name: "Example",
    });
    if (created.status !== "success") throw new Error("Create failed");
    const tag = required(created.tags[0]);
    expect(tag.color).toBe("#969696");
    expect(tag.modifiedByName).toBe("Actor Person");
    const service = createFixtureRecordService(session.ctx);
    const record = required(
      (
        await service.list(module, {
          viewId: required((await service.listViews(module))[0]).id,
          page: 1,
          perPage: 10,
        })
      ).records[0],
    );
    await service.tags.addTags(module, record.id, [tag.id]);
    expect(await countTagRecordsAction("synthetic", module, tag.id)).toEqual({
      status: "success",
      count: 1,
    });
    expect(
      await mutateTagCatalogueAction("synthetic", module, {
        kind: "rename",
        id: tag.id,
        name: "Renamed",
      }),
    ).toMatchObject({ tags: [{ id: tag.id, name: "Renamed" }] });
    expect(
      await mutateTagCatalogueAction("synthetic", module, {
        kind: "recolor",
        id: tag.id,
        color: "#f17574",
      }),
    ).toMatchObject({ tags: [{ id: tag.id, color: "#f17574" }] });
    expect(noteSettings).toHaveBeenLastCalledWith(session.ctx, {
      area: "tags",
      action: "updated",
      module,
      targetId: tag.id,
      targetName: "Renamed",
    });
    expect(await readRecordTagsAction("synthetic", module, record.id)).toMatchObject({
      tags: [{ id: tag.id, name: "Renamed", color: "#f17574" }],
    });
    expect(
      await mutateTagCatalogueAction("synthetic", module, { kind: "delete", id: tag.id }),
    ).toMatchObject({ tags: [] });
    expect(await readRecordTagsAction("synthetic", module, record.id)).toMatchObject({
      tags: [],
      catalogue: [],
    });
    expect(
      await mutateTagCatalogueAction("synthetic", module, { kind: "create", name: "x".repeat(51) }),
    ).toMatchObject({ status: "error", fieldErrors: { name: expect.any(Array) } });
  },
);

it("creates multiple tags atomically with default #969696 colour and rolls back on error", async () => {
  const created = await mutateTagCatalogueAction("synthetic", "Leads", {
    kind: "createMany",
    names: ["Alpha", "Beta"],
  });
  expect(created).toMatchObject({
    status: "success",
    tags: [
      { name: "Alpha", color: "#969696", modifiedByName: "Actor Person" },
      { name: "Beta", color: "#969696", modifiedByName: "Actor Person" },
    ],
  });
  expect(noteSettings).toHaveBeenCalledWith(
    session.ctx,
    expect.objectContaining({
      area: "tags",
      action: "created",
      module: "Leads",
      targetName: "Alpha",
    }),
    expect.objectContaining({
      area: "tags",
      action: "created",
      module: "Leads",
      targetName: "Beta",
    }),
  );

  // All-or-nothing when one item collides with an existing tag or duplicates another item.
  const collision = await mutateTagCatalogueAction("synthetic", "Leads", {
    kind: "createMany",
    names: ["Gamma", "alpha"],
  });
  expect(collision.status).toBe("error");
  const dup = await mutateTagCatalogueAction("synthetic", "Leads", {
    kind: "createMany",
    names: ["Delta", "delta"],
  });
  expect(dup.status).toBe("error");
  const overlong = await mutateTagCatalogueAction("synthetic", "Leads", {
    kind: "createMany",
    names: ["Epsilon", "x".repeat(51)],
  });
  expect(overlong.status).toBe("error");

  const after = await readTagCatalogueAction("synthetic", "Leads");
  if (after.status !== "success") throw new Error("Read failed");
  expect(after.tags.map((tag) => tag.name)).toEqual(["Alpha", "Beta"]);
});

it("reports canManage: false and refuses mutations when the user cannot configure the module", async () => {
  vi.mocked(getAccessSnapshot).mockResolvedValue({
    profileKind: "standard",
    closedApps: new Set(),
    permissions: {
      modules: { Leads: { view: true, create: false, edit: false, delete: false } },
      admin: { moduleCustomization: false },
      features: {},
      tools: {},
      importModules: [],
      exportModules: [],
      email: { mass: [] },
    },
    teamModules: new Map(),
  } as unknown as Awaited<ReturnType<typeof getAccessSnapshot>>);

  const read = await readTagCatalogueAction("synthetic", "Leads");
  expect(read).toMatchObject({ status: "success", canManage: false });
  const denied = await mutateTagCatalogueAction("synthetic", "Leads", {
    kind: "recolor",
    id: "any",
    color: "#f17574",
  });
  expect(denied.status).toBe("error");
});

it("allows managing the Solutions catalogue and reports an empty catalogue", async () => {
  expect(await readTagCatalogueAction("synthetic", "Solutions")).toMatchObject({
    status: "success",
    tags: [],
    canManage: true,
  });
});

it.each(["Cases", "Solutions"])(
  "keeps the %s catalogue isolated between organizations",
  async (module) => {
    const created = await mutateTagCatalogueAction("synthetic", module, {
      kind: "create",
      name: "Private",
    });
    if (created.status !== "success") throw new Error("Create failed");
    const tag = required(created.tags[0]);
    session.ctx = { ...session.ctx, orgId: randomUUID() };
    expect(await readTagCatalogueAction("synthetic", module)).toMatchObject({
      status: "success",
      tags: [],
    });
    expect(
      await mutateTagCatalogueAction("synthetic", module, {
        kind: "rename",
        id: tag.id,
        name: "Hijacked",
      }),
    ).toMatchObject({ status: "error" });
    expect(
      await mutateTagCatalogueAction("synthetic", module, {
        kind: "recolor",
        id: tag.id,
        color: "#f17574",
      }),
    ).toMatchObject({ status: "error" });
    expect(
      await mutateTagCatalogueAction("synthetic", module, { kind: "delete", id: tag.id }),
    ).toMatchObject({ status: "error" });
  },
);
