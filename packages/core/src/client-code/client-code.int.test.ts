import { closeDb, createDb, type Database, schema } from "@crm/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "../database";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { createWebTabs } from "../web-tabs";
import {
  CLIENT_CODE_LIMITS,
  ClientScripts,
  checkedScriptFile,
  StaticResources,
  setClientCodeEnabled,
  Widgets,
  widgetKey,
} from "./index";
import { zipOf } from "./zip-fixture";

let db: Database;
beforeAll(() => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
});
afterAll(async () => {
  if (db) await closeDb(db);
});

const scripts = new ClientScripts({
  fields: async (_ctx, module) => {
    if (module !== "Leads") throw new NotFoundError();
    return ["City", "Company"];
  },
});
const input = {
  name: "City check",
  description: "",
  module: "Leads",
  page: "create",
  event: "save",
  field: null,
  code: 'if (!page.values.City) page.stop("City?");',
};
const resources = new StaticResources();
const file = (text: string | Uint8Array, name = "lib.js") => ({
  name,
  bytes: typeof text === "string" ? new TextEncoder().encode(text) : text,
});
const organization = async () => {
  const { ctx: admin } = await createTestOrganization();
  return { admin, member: (await addAccessTestMember(admin)).ctx };
};

describe("client scripts", () => {
  it("keeps a version of every change and restores one as the newest", async () => {
    const { admin } = await organization();
    const made = await scripts.create(admin, input);
    expect(made).toMatchObject({ version: 1, active: true });
    const changed = await scripts.save(admin, made.id, { ...input, code: "return false;" }, 1);
    expect(changed.version).toBe(2);
    await expect(scripts.save(admin, made.id, input, 1)).rejects.toThrow(ConflictError);
    const back = await scripts.restore(admin, made.id, 1, changed.revision);
    expect(back).toMatchObject({ version: 3, code: input.code });
    expect((await scripts.versions(admin, made.id)).map((one) => one.restoredFrom)).toEqual([
      1,
      null,
      null,
    ]);
    // Nothing changed, nothing new.
    expect((await scripts.save(admin, made.id, input, back.revision)).version).toBe(3);
  });

  it("refuses code that cannot be read, wrong places and a taken name", async () => {
    const { admin } = await organization();
    const refuses = async (change: object, fields: object) => {
      const error = await scripts.create(admin, { ...input, ...change }).catch((e) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.fieldErrors).toEqual(fields);
    };
    await refuses({ code: "if (" }, { code: ["syntax"] });
    await refuses({ page: "list" }, { event: ["invalid"] });
    await refuses({ event: "field", field: "Secret" }, { field: ["invalid"] });
    await refuses({ code: "x".repeat(CLIENT_CODE_LIMITS.codeBytes + 1) }, { code: ["too_long"] });
    await scripts.create(admin, input);
    await refuses({ name: "CITY CHECK" }, { name: ["taken"] });
  });

  it("lets only administrators write, and everybody of the organization run", async () => {
    const { admin, member } = await organization();
    const { ctx: other } = await createTestOrganization();
    const { id, revision } = await scripts.create(admin, input);
    const attempts: ((ctx: OrgContext) => Promise<unknown>)[] = [
      (ctx) => scripts.list(ctx),
      (ctx) => scripts.get(ctx, id),
      (ctx) => scripts.create(ctx, { ...input, name: "Mine" }),
      (ctx) => scripts.save(ctx, id, input, revision),
      (ctx) => scripts.setActive(ctx, id, false),
      (ctx) => scripts.remove(ctx, id),
      (ctx) => scripts.versions(ctx, id),
      (ctx) => setClientCodeEnabled(ctx, false),
    ];
    for (const attempt of attempts) await expect(attempt(member)).rejects.toThrow(ForbiddenError);
    expect(await scripts.forPage(member, "Leads", "create")).toEqual([
      expect.objectContaining({ id, code: input.code }),
    ]);
    expect(await scripts.forPage(member, "Leads", "edit")).toEqual([]);
    expect(await scripts.forPage(other, "Leads", "create")).toEqual([]);
    expect(await scripts.running(other, id)).toBeNull();
    await expect(scripts.get(other, id)).rejects.toThrow(NotFoundError);
  });

  it("stops at once by its own switch and by the one for all", async () => {
    const { admin, member } = await organization();
    const { id } = await scripts.create(admin, input);
    const failure = { reason: "time", message: "", line: null };
    await scripts.noteFailure(member, id, failure);
    expect((await scripts.get(admin, id)).lastFailure).toMatchObject({
      reason: "time",
      userId: member.userId,
    });
    await setClientCodeEnabled(admin, false);
    expect(await scripts.forPage(member, "Leads", "create")).toEqual([]);
    expect(await scripts.running(member, id)).toBeNull();
    await expect(scripts.noteFailure(member, id, failure)).rejects.toThrow(NotFoundError);
    await setClientCodeEnabled(admin, true);
    expect(await scripts.running(member, id)).toMatchObject({ module: "Leads" });
    await scripts.setActive(admin, id, false);
    expect(await scripts.running(member, id)).toBeNull();
  });

  it("runs at most ten scripts on one page", async () => {
    const { admin } = await organization();
    for (let index = 0; index < CLIENT_CODE_LIMITS.scriptsPerPage; index++)
      await scripts.create(admin, { ...input, name: `Script ${index}` });
    await expect(scripts.create(admin, { ...input, name: "One more" })).rejects.toThrow(
      ConflictError,
    );
    const elsewhere = await scripts.create(admin, { ...input, name: "Edit", page: "edit" });
    await expect(scripts.save(admin, elsewhere.id, { ...input, name: "Edit" }, 1)).rejects.toThrow(
      ConflictError,
    );
  });
});

describe("static resources", () => {
  it.each([
    ["another type", file("1", "page.html")],
    ["two endings", file("1", "lib.js.html")],
    ["a control character in the name", file("1", "a\r\nX: y.js")],
    ["bytes that are no text", file(new Uint8Array([0xff, 0xfe, 0x41]))],
    ["nothing", file("  \n")],
    ["a page", file("<script>alert(1)</script>")],
    ["a module", file("export const a = 1;")],
    ["too much", file(new Uint8Array(CLIENT_CODE_LIMITS.resourceBytes + 1).fill(0x20))],
  ])("refuses %s", (_what, upload) => {
    expect(() => checkedScriptFile(upload)).toThrow(ValidationError);
  });

  it("keeps ten versions and the file of the newest", async () => {
    const { admin } = await organization();
    let saved = await resources.create(
      admin,
      { name: "Library", description: "" },
      file("globalThis.a = 1;", "C:\\code\\lib.js"),
    );
    expect(saved).toMatchObject({ fileName: "lib.js", size: 17, version: 1 });
    for (let index = 2; index <= 12; index++)
      saved = await resources.save(admin, saved.id, saved, saved.revision, file(`a = ${index};`));
    expect((await resources.versions(admin, saved.id)).map(({ version }) => version)).toEqual([
      12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
    ]);
    saved = await resources.restore(admin, saved.id, 3, saved.revision);
    const { bytes } = await resources.download(admin, saved.id, null);
    expect(Buffer.from(bytes).toString()).toBe("a = 3;");
    await expect(resources.save(admin, saved.id, saved, 1)).rejects.toThrow(ConflictError);
  });

  it("gives a file only to people a script loads it for", async () => {
    const { admin, member } = await organization();
    const { ctx: other } = await createTestOrganization();
    const { id } = await resources.create(admin, { name: "Lib", description: "" }, file("a = 1;"));
    await expect(resources.list(member)).rejects.toThrow(ForbiddenError);
    await expect(resources.download(member, id, 1)).rejects.toThrow(ForbiddenError);
    await expect(resources.running(member, id)).rejects.toThrow(NotFoundError);
    const script = await scripts.create(admin, { ...input, resourceIds: [id] });
    expect((await resources.running(member, id)).name).toBe("lib.js");
    await expect(resources.running(other, id)).rejects.toThrow(NotFoundError);
    expect((await scripts.forPage(member, "Leads", "create"))[0]?.resources).toEqual([
      { id, name: "Lib", version: 1 },
    ]);
    await expect(resources.remove(admin, id)).rejects.toThrow(ConflictError);
    await setClientCodeEnabled(admin, false);
    await expect(resources.running(member, id)).rejects.toThrow(NotFoundError);
    await scripts.remove(admin, script.id);
    expect((await resources.remove(admin, id)).id).toBe(id);
  });

  it("loads at most five files on one page", async () => {
    const { admin } = await organization();
    const ids: string[] = [];
    for (let index = 0; index < 6; index++)
      ids.push(
        (await resources.create(admin, { name: `Lib ${index}`, description: "" }, file("1;"))).id,
      );
    await scripts.create(admin, { ...input, resourceIds: ids.slice(0, 3) });
    await expect(
      scripts.create(admin, { ...input, name: "Second", resourceIds: ids.slice(3) }),
    ).rejects.toThrow(ConflictError);
    const second = await scripts.create(admin, {
      ...input,
      name: "Second",
      resourceIds: ids.slice(2, 5),
    });
    expect(second.resourceIds).toEqual(ids.slice(2, 5));
    await expect(
      scripts.create(admin, { ...input, name: "Third", resourceIds: [crypto.randomUUID()] }),
    ).rejects.toThrow(ValidationError);
  });
});

const widgets = new Widgets({
  module: async (_ctx, module) => {
    if (module !== "Leads") throw new NotFoundError();
  },
  origin: () => "https://crm.test",
});
const widget = {
  name: "Map",
  description: "",
  type: "web_tab",
  module: null,
  hosting: "internal",
  page: "/app/index.html",
  hosts: [],
};
const pack = (text = "<p>1</p>") =>
  zipOf({ name: "app/index.html", body: text }, { name: "app/main.js", body: "1;" });

describe("widgets", () => {
  it("keeps the files of every version and restores them", async () => {
    const { admin, member } = await organization();
    await expect(widgets.create(member, widget, pack())).rejects.toThrow(ForbiddenError);
    await expect(widgets.create(admin, widget)).rejects.toThrow(ValidationError);
    await expect(widgets.create(admin, { ...widget, page: "app/main.js" }, pack())).rejects.toThrow(
      /app\/index\.html/,
    );
    const made = await widgets.create(admin, widget, pack());
    expect(made).toMatchObject({ version: 1, page: "app/index.html", active: true });
    await expect(widgets.create(admin, widget, pack())).rejects.toThrow(ValidationError);
    const renamed = await widgets.save(admin, made.id, { ...widget, name: "Plan" }, 1);
    expect(renamed.version).toBe(1);
    const changed = await widgets.save(admin, made.id, widget, renamed.revision, pack("<p>2</p>"));
    expect(changed.version).toBe(2);
    await expect(widgets.save(admin, made.id, widget, 1)).rejects.toThrow(ConflictError);
    expect((await widgets.restore(admin, made.id, 1, changed.revision)).version).toBe(3);
    expect((await widgets.versions(admin, made.id)).map((one) => one.restoredFrom)).toEqual([
      1,
      null,
      null,
    ]);
  });

  it("refuses our own address and unknown modules", async () => {
    const { admin } = await organization();
    for (const change of [
      { hosting: "external", page: "https://crm.test/crm/acme" },
      { hosts: ["https://crm.test"] },
    ])
      await expect(widgets.create(admin, { ...widget, ...change }, pack())).rejects.toThrow(
        /address of this CRM/,
      );
    await expect(
      widgets.create(admin, { ...widget, type: "button", module: "Nothing" }, pack()),
    ).rejects.toThrow(NotFoundError);
  });

  it("offers what is on, where it belongs", async () => {
    const { admin, member } = await organization();
    const { ctx: other } = await createTestOrganization();
    const button = await widgets.create(
      admin,
      { ...widget, type: "button", module: "Leads" },
      pack(),
    );
    await widgets.create(admin, { ...widget, name: "News", type: "home" }, pack());
    expect((await widgets.offered(member, "Leads")).map(({ name }) => name)).toEqual(["Map"]);
    expect((await widgets.offered(member, null)).map(({ name }) => name)).toEqual(["News"]);
    expect(await widgets.offered(other, "Leads")).toEqual([]);
    await expect(widgets.open(other, button.id)).rejects.toThrow(NotFoundError);
    await widgets.setActive(admin, button.id, false);
    expect(await widgets.offered(member, "Leads")).toEqual([]);
    await expect(widgets.open(member, button.id)).rejects.toThrow(NotFoundError);
    await setClientCodeEnabled(admin, false);
    expect(await widgets.offered(member, null)).toEqual([]);
  });

  it("gives files only while the session, the membership and the widget last", async () => {
    const { admin } = await organization();
    const { ctx: other } = await createTestOrganization();
    const { id } = await widgets.create(admin, widget, pack());
    const session = async (userId: string, expiresAt: Date) => {
      const [row] = await getDb()
        .insert(schema.sessions)
        .values({ userId, expiresAt, token: crypto.randomUUID() })
        .returning({ id: schema.sessions.id });
      return row?.id ?? "";
    };
    const later = new Date(Date.now() + 60_000);
    const key = (of: string, org = admin.orgId, version = 1) =>
      widgetKey({ session: of, org, widget: id, version });
    const own = key(await session(admin.userId, later));
    const page = await widgets.file(new Headers(), own, "app/index.html");
    expect(page?.type).toBe("text/html; charset=utf-8");
    expect(Buffer.from(page?.bytes ?? []).toString()).toBe("<p>1</p>");
    expect(await widgets.file(new Headers(), own, "app/../app/index.html")).toBeNull();
    expect(await widgets.file(new Headers(), own, "other.html")).toBeNull();
    expect(await widgets.file(new Headers(), "x.y", "app/index.html")).toBeNull();
    const refused = [
      key(await session(admin.userId, new Date(Date.now() - 1000))),
      key(crypto.randomUUID()),
      key(await session(other.userId, later)),
      key(await session(other.userId, later), other.orgId),
      key(await session(admin.userId, later), admin.orgId, 9),
    ];
    for (const bad of refused)
      expect(await widgets.file(new Headers(), bad, "app/index.html")).toBeNull();
    await setClientCodeEnabled(admin, false);
    expect(await widgets.file(new Headers(), own, "app/index.html")).toBeNull();
    await setClientCodeEnabled(admin, true);
    await widgets.setActive(admin, id, false);
    expect(await widgets.file(new Headers(), own, "app/index.html")).toBeNull();
  });

  it("stays while a web tab shows it", async () => {
    const { admin } = await organization();
    const tabs = createWebTabs({
      assertManager: async () => {},
      reservedNames: async () => [],
      origin: () => "https://crm.test",
      widget: (ctx, id) => widgets.forWebTab(ctx, id),
    });
    const home = await widgets.create(admin, { ...widget, name: "News", type: "home" }, pack());
    const { id, revision } = await widgets.create(admin, widget, pack());
    const tab = { name: "Places", url: "", profileIds: [], folder: "root" as const };
    await expect(tabs.create(admin, { ...tab, widgetId: home.id, parameters: [] })).rejects.toThrow(
      NotFoundError,
    );
    const made = await tabs.create(admin, { ...tab, widgetId: id, parameters: [] });
    expect(await tabs.open(admin, made.id)).toEqual({ name: "Places", url: "", widgetId: id });
    await expect(widgets.remove(admin, id)).rejects.toThrow(ConflictError);
    await expect(widgets.save(admin, id, { ...widget, type: "home" }, revision)).rejects.toThrow(
      ConflictError,
    );
    await tabs.remove(admin, made.id);
    expect((await widgets.remove(admin, id)).id).toBe(id);
  });
});
