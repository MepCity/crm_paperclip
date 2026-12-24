import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  createRole,
  createSharingRule,
  listProfiles,
  listRoles,
  setTeamMembers,
  updateProfile,
} from "@crm/core/access";
import { MCP_SCOPES } from "@crm/core/mcp";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";
import { getTeamspaces } from "@/lib/teamspaces";
import { territories } from "@/lib/territories";
import { sdkClient } from "./test-client";

const SERVER = "crm-data-operations";
type Client = Awaited<ReturnType<typeof sdkClient>>;
type Person = Awaited<ReturnType<typeof addAccessTestMember>>;

/** What a tool answers the official client, or `{ refused }`. */
// biome-ignore lint/suspicious/noExplicitAny: every tool answers with another shape
async function call(client: Client, name: string, input: object = {}): Promise<any> {
  const { content, isError } = await client.callTool({
    name,
    arguments: input as Record<string, unknown>,
  });
  const [block] = content as { text: string }[];
  const text = block?.text ?? "";
  return isError ? { refused: text } : JSON.parse(text);
}

/** Everything that opens a record to somebody besides owning it, through the official client. */
describe("the rights of a person in the hands of a client", () => {
  let ctx: OrgContext;
  let profile: string;
  const add = (role?: string) =>
    addAccessTestMember(ctx, { profile, ...(role ? { role } : {}) }) as Promise<Person>;
  const connect = (person: { ctx: OrgContext }) =>
    sdkClient(person.ctx, SERVER, [MCP_SCOPES.read, MCP_SCOPES.execute]);

  /** The ways that lead to one record of a module with this name. */
  async function ways(client: Client, module: string, id: string, name: string) {
    const field = module === "Leads" ? "Last_Name" : "Name";
    const [one, list, count, found, query] = await Promise.all([
      call(client, "getRecord", { module, id }),
      call(client, "getRecords", { module, fields: [field] }),
      call(client, "getRecordCount", { module }),
      call(client, "searchRecords", { text: name }),
      call(client, "executeCOQLQuery", { query: `SELECT id FROM ${module} WHERE id = '${id}'` }),
    ]);
    return {
      one: one.id === id,
      list: JSON.stringify(list).includes(id),
      count: count.count > 0,
      search: JSON.stringify(found).includes(id),
      query: JSON.stringify(query).includes(id),
    };
  }
  const all = (open: boolean) => ({
    ...{ one: open, list: open, count: open, search: open, query: open },
  });
  const change = async (client: Client, module: string, id: string) => {
    const records = [{ id, ...(module === "Leads" ? { City: "Foça" } : { Email: "b@c.test" }) }];
    const { done } = await call(client, "updateRecords", { module, records });
    return done === 1;
  };

  let db: Database;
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
    ({ ctx } = await createTestOrganization());
    const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
    const made = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "AI" });
    profile = made.id;
    const { permissions } = made;
    await updateProfile(ctx, {
      profileId: profile,
      permissions: {
        ...permissions,
        tools: { ...permissions.tools, onlyListSubordinates: true },
        features: { ...permissions.features, mcp: { getData: true, executeActions: true } },
      },
    });
  }, 120_000);
  afterAll(async () => {
    installRecordPersistence(undefined);
    if (db) await closeDb(db);
  });

  it("a territory opens its records for reading, and closes them at once", async () => {
    const [member, outsider] = [await add(), await add()];
    const service = territories(ctx);
    await service.start("scratch");
    await service.switchRules({ leadRules: true, dealRules: false });
    await service.save({
      ...{ name: "Coast", description: "", parentId: null, managerId: null, permission: "read" },
      memberIds: [member.ctx.userId],
      rules: {
        ...{ Accounts: null, Deals: null },
        Leads: { rows: [{ field: "City", comparator: "equal", value: "Izmir" }], pattern: "1" },
      } as never,
    });
    const { id } = await getRecordService(ctx).create("Leads", {
      ...{ Last_Name: "Harbourmaster", Company: "Port", City: "Izmir" },
    });
    const [inside, outside] = [await connect(member), await connect(outsider)];
    expect(await ways(inside, "Leads", id, "Harbourmaster")).toEqual(all(true));
    expect(await ways(outside, "Leads", id, "Harbourmaster")).toEqual(all(false));
    expect(await change(inside, "Leads", id)).toBe(false);
    await service.activate(false);
    // The same connection: the rights are read again with every call.
    expect(await ways(inside, "Leads", id, "Harbourmaster")).toEqual(all(false));
  });

  it("a sharing rule opens the records of one role to another, as far as it says", async () => {
    const top = (await listRoles(ctx)).find(({ parentRoleId }) => !parentRoleId)?.id as string;
    const role = async (name: string) =>
      (await createRole(ctx, { name, parentRoleId: top })).id as string;
    const [givers, readers, writers] = [
      ...[await role("Givers"), await role("Readers"), await role("Writers")],
    ] as [string, string, string];
    const [giver, reader, writer, nobody] = [
      ...[await add("Givers"), await add("Readers"), await add("Writers"), await add()],
    ] as [Person, Person, Person, Person];
    for (const [name, targetId, level] of [
      ["Read", readers, "read"],
      ["Write", writers, "read_write"],
    ] as const)
      await createSharingRule(ctx, {
        ...{ module: "Leads", name, sourceKind: "role", sourceId: givers },
        ...{ targetKind: "role", targetId, level },
      });
    const { results } = await call(await connect(giver), "createRecords", {
      ...{ module: "Leads", request_key: randomUUID() },
      records: [{ Last_Name: "Lighthouse", Company: "Port" }],
    });
    const { id } = results[0];
    for (const [person, open, writes] of [
      [reader, true, false],
      [writer, true, true],
      [nobody, false, false],
    ] as const) {
      const client = await connect(person);
      expect(await ways(client, "Leads", id, "Lighthouse")).toEqual(all(open));
      expect(await change(client, "Leads", id)).toBe(writes);
      const deleted = await call(client, "deleteRecords", { module: "Leads", ids: [id] });
      expect(deleted.done).toBeUndefined();
    }
  });

  it("a team module exists for its people alone, and each acts by the part they have", async () => {
    const [manager, member, outsider] = [await add(), await add(), await add()];
    const { id: teamspaceId } = await getTeamspaces().create(ctx, {
      ...{ name: "Office", description: "", icon: "", known: [], adminUserId: ctx.userId },
      items: [{ kind: "folder", id: "f1", name: "Requests", links: [] }],
      ...{ everyone: false },
      subjects: [ctx, manager.ctx, member.ctx].map(({ userId }) => ({ kind: "user", id: userId })),
    });
    const { apiName: module } = await getMadeModules(ctx).createTeam({
      ...{ singular: "Leave", plural: "Leaves", teamspaceId, folderId: "f1" },
    });
    await setTeamMembers(ctx, module, [manager.ctx.userId], "manager");
    await setTeamMembers(ctx, module, [member.ctx.userId], "member");
    const [managing, inside, outside] = [
      ...[await connect(manager), await connect(member), await connect(outsider)],
    ] as [Client, Client, Client];
    const { results } = await call(managing, "createRecords", {
      ...{ module, request_key: randomUUID(), records: [{ Name: "Sabbatical" }] },
    });
    const { id } = results[0];
    expect(await ways(managing, module, id, "Sabbatical")).toEqual(all(true));
    expect(await ways(inside, module, id, "Sabbatical")).toEqual(all(true));
    // A member changes what is their own.
    expect(await change(inside, module, id)).toBe(false);
    expect(await change(managing, module, id)).toBe(true);
    expect(await ways(outside, module, id, "Sabbatical")).toEqual(all(false));
    for (const [client, there] of [
      [inside, true],
      [outside, false],
    ] as const)
      expect(JSON.stringify(await call(client, "getModules")).includes(`"${module}"`)).toBe(there);
  });

  it("a list of subordinates only names no other colleague", async () => {
    const top = (await listRoles(ctx)).find(({ parentRoleId }) => !parentRoleId)?.id as string;
    const lead = await createRole(ctx, { name: "Lead", parentRoleId: top });
    await createRole(ctx, { name: "Under", parentRoleId: lead.id });
    const [boss, under, beside] = [await add("Lead"), await add("Under"), await add()];
    const listed = async (person: Person) => {
      const { users } = await call(await connect(person), "getUsers");
      return users.map(({ id }: { id: string }) => id).sort();
    };
    expect(await listed(boss)).toEqual([boss.ctx.userId, under.ctx.userId].sort());
    expect(await listed(beside)).toEqual([beside.ctx.userId]);
  });
});
