import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as admin from "../../access/admin";
import { getAccessSnapshot } from "../../access/context";
import { accessApproverDirectory } from "../../approvals/directory";
import { requireOrgContext, withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../../testing";
import { createFixtureRecordService } from "../fixture";
import { forgetRecordStoresForTests } from "../fixture/open-store";
import { TerritoryService } from "../fixture/territory-service";
import type { TerritoryInput } from "../territories";
import { createRecordPersistence, installRecordPersistence } from "./index";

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
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

const input = (name: string, over: Partial<TerritoryInput> = {}): TerritoryInput => ({
  name,
  description: "",
  parentId: null,
  managerId: null,
  memberIds: [],
  permission: "read",
  rules: {
    Accounts: {
      rows: [{ field: "Industry", comparator: "equal", value: "Education" }],
      pattern: "1",
    },
    Leads: null,
    Deals: null,
  },
  ...over,
});
const services = (ctx: OrgContext) =>
  new TerritoryService(ctx, {
    access: getAccessSnapshot,
    groupsWith: (id) => admin.groupsWithTerritory(ctx, id),
  });

describe("territories in the database", () => {
  it("gives and takes access at once, for the next request of a member", async () => {
    const { ctx } = await createTestOrganization();
    // Side by side in the seeded roles, so that neither sees the other's records.
    const member = await addAccessTestMember(ctx);
    const owner = await addAccessTestMember(ctx);
    // A new request reads the version with the membership, as the application does.
    const next = () => requireOrgContext(member.headers, ctx.orgSlug);
    const readable = async (id: string) => {
      const request = await next();
      return createFixtureRecordService(request, { access: () => getAccessSnapshot(request) })
        .get("Accounts", id)
        .then(
          () => true,
          () => false,
        );
    };
    const mine = await requireOrgContext(owner.headers, ctx.orgSlug);
    const { id } = await createFixtureRecordService(mine, {
      access: () => getAccessSnapshot(mine),
      listMemberIds: async () => [owner.user.id],
    }).create("Accounts", { Account_Name: "School", Industry: "Education" });
    expect(await readable(id)).toBe(false);

    const territories = services(ctx);
    const before = (await next()).accessVersion as number;
    await territories.start("scratch");
    let north = await territories.save(input("North", { memberIds: [member.user.id] }));
    await territories.settled();
    expect((await next()).accessVersion).toBeGreaterThan(before);
    expect(await readable(id)).toBe(true);

    // Everything is there again after a restart.
    forgetRecordStoresForTests();
    expect(await readable(id)).toBe(true);
    expect((await services(ctx).overview()).territories).toHaveLength(1);

    const again = services(ctx);
    north = await again.save(input("North"), { id: north.id, revision: north.revision });
    expect(await readable(id)).toBe(false);
    north = await again.save(input("North", { memberIds: [member.user.id] }), {
      id: north.id,
      revision: north.revision,
    });
    expect(await readable(id)).toBe(true);
    await again.activate(false);
    expect(await readable(id)).toBe(false);
    await again.activate(true);
    await again.settled();
    expect(await readable(id)).toBe(true);
    await again.remove(north.id);
    expect(await readable(id)).toBe(false);
    await again.settled();
    await expect(services(await next()).overview()).rejects.toMatchObject({
      name: "ForbiddenError",
    });
  });

  it("puts territories in groups, which sharing rules and approvals follow", async () => {
    const { ctx } = await createTestOrganization();
    const member = await addAccessTestMember(ctx);
    const territories = services(ctx);
    await territories.start("scratch");
    const parent = await territories.save(input("Parent"));
    const child = await territories.save(
      input("Child", { parentId: parent.id, memberIds: [member.user.id] }),
    );
    const group = await admin.createGroup(ctx, {
      name: "By territory",
      members: [{ kind: "territory_and_subordinates", id: parent.id }],
    });
    const inGroup = async () =>
      (await getAccessSnapshot(await requireOrgContext(member.headers, ctx.orgSlug))).groupIds?.has(
        group.id,
      );
    expect(await inGroup()).toBe(true);
    expect(
      await withOrg(ctx, (tx) => accessApproverDirectory.groupMembers(tx, ctx.orgId, [group.id])),
    ).toEqual([member.user.id]);
    await admin.updateGroup(ctx, {
      groupId: group.id,
      members: [{ kind: "territory", id: parent.id }],
    });
    expect(await inGroup()).toBe(false);
    await expect(territories.remove(parent.id)).rejects.toMatchObject({ name: "ConflictError" });
    await territories.remove(child.id);
    // Of another organization.
    const other = await createTestOrganization();
    await expect(
      admin.createGroup(other.ctx, {
        name: "Foreign",
        members: [{ kind: "territory", id: parent.id }],
      }),
    ).rejects.toMatchObject({ name: "ValidationError" });
    await territories.settled();
  });
});
