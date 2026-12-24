import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getAccessSnapshot } from "../../access/context";
import { requireOrgContext } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../../testing";
import type { DealTeamService } from "../deal-team";
import { createFixtureRecordService } from "../fixture";
import { forgetRecordStoresForTests } from "../fixture/open-store";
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

it("keeps the setup, the teams and the preferred teams over a restart", async () => {
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  const other = await createTestOrganization();
  const ids = [ctx.userId, member.user.id];
  const service = (who: OrgContext) =>
    createFixtureRecordService(who, {
      access: () => getAccessSnapshot(who),
      listMemberIds: async () => ids,
    });
  const teams = (who: OrgContext) => service(who).dealTeams as DealTeamService;
  const { id: account } = await service(ctx).create("Accounts", { Account_Name: "Port" });
  const { id } = await service(ctx).create("Deals", {
    ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
    ...{ Account_Name: { module: "Accounts", id: account }, Amount: 100 },
  } as never);
  const settings = await teams(ctx).configure(
    {
      layoutIds: ["Deals:layout:default"],
      roles: [{ name: "Engineer", active: true, revenue: 33.33, overlay: 0 }],
      ...{ preferred: true, splits: { revenue: true, overlay: false } },
    },
    0,
  );
  const role = settings.roles[0]?.id ?? "";
  const bob = { user: member.user.id, role, access: "read" as const };
  await teams(ctx).savePreferredTeam([bob]);
  const readable = async () => {
    const who = await requireOrgContext(member.headers, ctx.orgSlug);
    return service(who)
      .get("Deals", id)
      .then(
        () => true,
        () => false,
      );
  };
  expect(await readable()).toBe(false);
  expect(await teams(ctx).addPreferred(id)).toBe(1);
  expect(await readable()).toBe(true);

  forgetRecordStoresForTests();
  expect(await readable()).toBe(true);
  expect(await teams(ctx).settings()).toEqual(settings);
  expect(await teams(ctx).preferredTeam()).toEqual([bob]);
  const lines = (await teams(ctx).of(id))?.lines.map(({ user, amount }) => [user, amount]);
  expect(lines).toEqual([
    [ctx.userId, 66.67],
    [member.user.id, 33.33],
  ]);
  // Another organization has neither the setup nor the deal.
  expect(await teams(other.ctx).settings()).toBeNull();
  await expect(service(other.ctx).get("Deals", id)).rejects.toMatchObject({ code: "not_found" });

  await teams(ctx).remove(id, member.user.id);
  expect(await readable()).toBe(false);
  await teams(ctx).add(id, [bob]);
  await teams(ctx).activate(false);
  forgetRecordStoresForTests();
  expect(await readable()).toBe(false);
  await teams(ctx).activate(true);
  expect(await readable()).toBe(true);
});
