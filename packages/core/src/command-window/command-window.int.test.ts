import { closeDb, createDb, type Database } from "@crm/db";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CLIENT_CODE_LIMITS, ClientScripts, setClientCodeEnabled } from "../client-code";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { COMMAND_LIMITS, CommandWindow } from "./index";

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

const scripts = new ClientScripts({ fields: async () => ["City"] });
const commands = new CommandWindow(scripts);
const input = {
  name: "Greet",
  description: "Says hello",
  module: "",
  page: "command",
  event: "run",
  field: null,
  code: 'page.message("Hello");',
};
const organization = async () => {
  const { ctx: admin } = await createTestOrganization();
  return { admin, member: (await addAccessTestMember(admin)).ctx };
};

it("offers the commands an administrator wrote to everybody, and their code one by one", async () => {
  const { admin, member } = await organization();
  const { ctx: other } = await createTestOrganization();
  const { id } = await scripts.create(admin, input);
  expect(await commands.read(member)).toEqual({
    shortcuts: true,
    recent: [],
    commands: [{ id, name: "Greet", description: "Says hello", keys: null }],
    manages: false,
  });
  expect(await commands.read(admin)).toMatchObject({ manages: true });
  expect(await scripts.command(member, id)).toMatchObject({ code: input.code });
  expect(await scripts.running(member, id)).toEqual({ id, module: "", name: "Greet" });
  expect((await commands.read(other)).commands).toEqual([]);
  await expect(scripts.command(other, id)).rejects.toThrow(NotFoundError);
  // It belongs to no page of a module, and a script of a page is no command.
  expect(await scripts.forPage(member, "", "command")).toEqual([]);
  const page = await scripts.create(admin, {
    ...input,
    name: "Page",
    module: "Leads",
    page: "create",
    event: "load",
  });
  await expect(scripts.command(member, page.id)).rejects.toThrow(NotFoundError);
  await setClientCodeEnabled(admin, false);
  expect((await commands.read(member)).commands).toEqual([]);
  await expect(scripts.command(member, id)).rejects.toThrow(NotFoundError);
});

it("refuses a command with a module, a page without one and the 31st command", async () => {
  const { admin } = await organization();
  for (const change of [{ module: "Leads" }, { page: "create", event: "load" }])
    await expect(scripts.create(admin, { ...input, ...change })).rejects.toMatchObject({
      fieldErrors: { module: ["required"] },
    });
  for (let index = 0; index < CLIENT_CODE_LIMITS.commands; index++)
    await scripts.create(admin, { ...input, name: `Command ${index}` });
  await expect(scripts.create(admin, input)).rejects.toThrow(ConflictError);
});

it("keeps the commands a person used last and the choice about keys", async () => {
  const { admin, member } = await organization();
  for (let index = 0; index < COMMAND_LIMITS.recent + 2; index++)
    await commands.change(member, { used: `go:module${index}` });
  await commands.change(member, { used: "go:module5" });
  await commands.change(member, { shortcuts: false });
  const { recent, shortcuts } = await commands.read(member);
  expect(recent).toHaveLength(COMMAND_LIMITS.recent);
  expect(recent.slice(0, 3)).toEqual(["go:module5", "go:module9", "go:module8"]);
  expect(shortcuts).toBe(false);
  expect(await commands.read(admin)).toMatchObject({ recent: [], shortcuts: true });
  // Not a place for records or anything else.
  for (const used of ["record:1", "go:<b>", "x"])
    await expect(commands.change(member, { used })).rejects.toThrow(ValidationError);
});

it("gives a command keys for one person until it is switched off or deleted", async () => {
  const { admin, member } = await organization();
  const { id } = await scripts.create(admin, input);
  const { id: second } = await scripts.create(admin, { ...input, name: "Second" });
  const keysOf = async (ctx: typeof admin) =>
    (await commands.read(ctx)).commands.map(({ keys }) => keys);
  expect(await commands.setKeys(member, id, { keys: "G H" })).toBe("gh");
  expect(await keysOf(member)).toEqual(["gh", null]);
  expect(await keysOf(admin)).toEqual([null, null]);
  for (const keys of ["c", "cc", "acc", "g", "gh"])
    await expect(commands.setKeys(member, second, { keys })).rejects.toMatchObject({
      fieldErrors: { keys: [expect.stringContaining("another shortcut")] },
    });
  // The refused ones changed nothing, and somebody else may use the same keys.
  await commands.setKeys(admin, second, { keys: "gh" });
  await commands.setKeys(member, second, { keys: "s" });
  await commands.setKeys(member, second, { keys: null });
  expect(await keysOf(member)).toEqual(["gh", null]);
  await scripts.setActive(admin, id, false);
  await expect(commands.setKeys(member, id, { keys: "x" })).rejects.toThrow(NotFoundError);
  await scripts.setActive(admin, id, true);
  expect(await keysOf(member)).toEqual([null, null]);
  await scripts.remove(admin, second);
  expect(await keysOf(admin)).toEqual([null]);
});
