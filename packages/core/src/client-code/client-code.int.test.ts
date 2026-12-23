import { closeDb, createDb, type Database } from "@crm/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  CLIENT_CODE_LIMITS,
  ClientScripts,
  checkedScriptFile,
  StaticResources,
  setClientCodeEnabled,
} from "./index";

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
