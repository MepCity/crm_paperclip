import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import {
  cloneProfile,
  createRole,
  listRoles,
  previewHierarchy,
  putFieldPermissions,
  saveHierarchy,
  setMemberAccess,
  updateProfile,
} from "../access";
import { getDb } from "../database";
import { saveMaskingSettings } from "../masking";
import { NO_MASKING } from "../masking/model";
import type { FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { dealTeamFields } from "../records/fixture/deal-team";
import { dealsMetadata } from "../records/fixture/deals/metadata";
import { getFiscalYear, previewFiscalYear, saveFiscalYear, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import type { ForecastInput, ForecastSettingsInput } from "./model";
import { createForecastService, type ForecastSource } from "./service";
import {
  COMPANY_NODE,
  FORMER_NODE,
  findNode,
  forecastNodes,
  memberOf,
  othersNode,
  roleNode,
  teamNode,
  UNASSIGNED_NODE,
  userNode,
} from "./tree";

const SETTINGS: ForecastSettingsInput = {
  model: "top_down",
  revenueField: "Amount",
  quantity: true,
  categories: {},
  stages: { "Needs Analysis": "best_case" },
};
const MAY: ForecastInput = {
  name: "Sales",
  measure: "revenue",
  unit: "period",
  year: 2026,
  number: 5,
  criteria: null,
  targets: {},
};

/** An organization with an administrator, a manager and two people below the manager. */
async function setup(
  settings: ForecastSettingsInput | null = SETTINGS,
  more: readonly FieldDefinition[] = [],
) {
  const { ctx: admin } = await createTestOrganization();
  const manager = (await listRoles(admin)).find((role) => role.name === "Manager");
  if (!manager) throw new Error("No manager role");
  const rep = await createRole(admin, { name: "Rep", parentRoleId: manager.id });
  const boss = (await addAccessTestMember(admin, { role: "Manager" })).ctx;
  const one = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const two = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const deals: RecordData[] = [];
  const add = (owner: string, amount: number | null, fields: Record<string, FieldValue> = {}) => {
    const deal = {
      id: randomUUID(),
      fields: {
        Deal_Name: `Deal ${deals.length + 1}`,
        Owner: owner,
        Stage: "Closed Won",
        Closing_Date: "2026-05-15",
        Amount: amount,
        ...fields,
      },
    };
    deals.push(deal);
    return deal;
  };
  const clock = { now: new Date("2026-05-20T09:00:00Z") };
  /** Deals that a user may not open. */
  const closedTo = new Map<string, string[]>();
  let fields = [...dealsMetadata.fields, ...more];
  const source: ForecastSource = {
    fields: async () => fields,
    setStageCategories: async (_ctx, categories) => {
      fields = fields.map((field) =>
        field.apiName === "Stage" && field.picklist
          ? {
              ...field,
              picklist: field.picklist.map((option) => {
                const forecastCategory = categories[option.storedValue];
                return option.stage && forecastCategory
                  ? { ...option, stage: { ...option.stage, forecastCategory } }
                  : option;
              }),
            }
          : field,
      );
    },
    deals: async (_ctx, { from, to }) =>
      deals.filter(({ fields }) => {
        const day = String(fields.Closing_Date);
        return day >= from && day <= to;
      }),
    currency: async () => "TRY",
    readable: async (ctx, ids) =>
      new Set(ids.filter((id) => !closedTo.get(ctx.userId)?.includes(id))),
  };
  const start = () => createForecastService({ source, now: () => clock.now });
  const service = start();
  if (settings) await service.saveSettings(admin, settings);
  const figures = async (ctx: OrgContext, id: string) => (await service.get(ctx, id)).forecast.tree;
  return {
    ...{ admin, boss, one, two, rep, manager, deals },
    ...{ add, clock, closedTo, service, start, figures },
  };
}

it("adds up won and open deals per person in the home currency", async () => {
  const { admin, boss, one, two, add, service, figures } = await setup();
  add(one.userId, 100.1);
  add(one.userId, 200.2);
  add(two.userId, 10, { Currency: "USD", Exchange_Rate: 40.5 });
  add(two.userId, 50, { Stage: "Qualification", Closing_Date: "2026-05-31" });
  add(boss.userId, 70, { Stage: "Needs Analysis", Closing_Date: "2026-05-01" });
  add(boss.userId, null, { Stage: "Negotiation/Review" });
  add(one.userId, 999, { Stage: "Closed Lost" });
  add(one.userId, 5000, { Closing_Date: "2026-04-30" });
  add(one.userId, 5000, { Closing_Date: "2026-06-01" });
  add(randomUUID(), 1);
  const id = await service.create(admin, MAY);
  const tree = await figures(admin, id);
  expect(tree.figures).toEqual({
    closed: { count: 4, value: 706.3 },
    pipeline: { count: 2, value: 50 },
    best_case: { count: 1, value: 70 },
    omitted: { count: 1, value: 999 },
  });
  expect(findNode(tree, userNode(one.userId))?.figures.closed).toEqual({ count: 2, value: 300.3 });
  expect(findNode(tree, FORMER_NODE)?.figures.closed).toEqual({ count: 1, value: 1 });

  const quantity = await service.create(admin, { ...MAY, measure: "quantity" });
  expect((await figures(admin, quantity)).figures.closed).toEqual({ count: 4, value: 4 });

  // Every number is the sum of the deals that stand behind it.
  for (const node of forecastNodes(tree))
    for (const category of ["closed", "open", "omitted"] as const) {
      const page = await service.deals(admin, id, {
        node: node.id,
        category,
        page: 1,
        pageSize: 100,
      });
      const counted =
        category === "open"
          ? [node.figures.pipeline, node.figures.best_case]
          : [node.figures[category]];
      expect(page.count).toBe(counted.reduce((sum, figure) => sum + (figure?.count ?? 0), 0));
      expect(page.value).toBe(counted.reduce((sum, figure) => sum + (figure?.value ?? 0), 0));
      expect(page.deals).toHaveLength(page.count);
    }
});

it("counts only the deals that meet the conditions", async () => {
  const { admin, one, add, service, figures } = await setup();
  add(one.userId, 100);
  add(one.userId, 900);
  const id = await service.create(admin, {
    ...MAY,
    criteria: { field: "Amount", comparator: "greater_than", value: 500 },
  });
  expect((await figures(admin, id)).figures.closed).toEqual({ count: 1, value: 900 });
  await service.update(admin, id, { name: "All", criteria: null });
  expect((await figures(admin, id)).figures.closed).toEqual({ count: 2, value: 1000 });
  await expect(
    service.create(admin, {
      ...MAY,
      criteria: { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
    }),
  ).rejects.toMatchObject({ fieldErrors: { criteria: [expect.anything()] } });
  await expect(
    service.create(admin, {
      ...MAY,
      criteria: { field: "Missing", comparator: "equal", value: "x" },
    }),
  ).rejects.toMatchObject({ code: "validation" });
});

it("shows and lets people change only their part of the hierarchy", async () => {
  const { admin, boss, one, two, rep, manager, add, service, figures } = await setup();
  add(one.userId, 100);
  add(two.userId, 10);
  add(admin.userId, 1);
  const id = await service.create(admin, {
    ...MAY,
    targets: { company: 1000, [`role:${manager.id}`]: 600, [userNode(one.userId)]: 200 },
  });
  const ids = async (ctx: OrgContext) =>
    [...forecastNodes(await figures(ctx, id))].map((node) => node.id);
  expect(await ids(one)).toEqual([userNode(one.userId)]);
  expect((await ids(boss)).sort()).toEqual(
    [
      `role:${manager.id}`,
      userNode(boss.userId),
      `role:${rep.id}`,
      userNode(one.userId),
      userNode(two.userId),
    ].sort(),
  );
  expect(await ids(admin)).toContain(COMPANY_NODE);
  const query = { page: 1, pageSize: 10 };
  await expect(
    service.deals(one, id, { ...query, node: userNode(two.userId) }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(service.deals(boss, id, { ...query, node: COMPANY_NODE })).rejects.toMatchObject({
    code: "not_found",
  });

  await service.setTargets(boss, id, { [userNode(two.userId)]: 300 });
  for (const refused of [{ [userNode(boss.userId)]: 1 }, { company: 1 }])
    await expect(service.setTargets(boss, id, refused)).rejects.toMatchObject({
      code: "permission_denied",
    });
  await expect(service.setTargets(one, id, { [userNode(one.userId)]: 1 })).rejects.toMatchObject({
    code: "permission_denied",
  });
  expect(findNode(await figures(admin, id), `role:${rep.id}`)?.split).toBe(500);

  for (const ctx of [boss, one]) {
    await expect(service.create(ctx, MAY)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.remove(ctx, id)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.saveSettings(ctx, SETTINGS)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(service.previewSettings(ctx, SETTINGS)).rejects.toMatchObject({
      code: "permission_denied",
    });
  }
});

it("is closed to profiles without the feature or the deals", async () => {
  const { admin, one, service } = await setup();
  const [access] = await getDb()
    .select()
    .from(schema.memberAccess)
    .where(
      and(
        eq(schema.memberAccess.organizationId, admin.orgId),
        eq(schema.memberAccess.userId, one.userId),
      ),
    );
  const profile = await cloneProfile(admin, {
    sourceProfileId: access?.profileId ?? "",
    name: "No forecasts",
  });
  await setMemberAccess(admin, { userId: one.userId, profileId: profile.id });
  const fresh = { ...one, accessVersion: undefined };
  expect((await service.overview(fresh)).forecasts).toEqual([]);
  const { permissions } = profile;
  await updateProfile(admin, {
    profileId: profile.id,
    permissions: {
      ...permissions,
      features: { ...permissions.features, forecasts: { view: false } },
    },
  });
  await expect(service.overview(fresh)).rejects.toMatchObject({ code: "permission_denied" });
});

it("does not show a forecast whose conditions ask for a field the person may not see", async () => {
  const { admin, one, add, service } = await setup();
  add(one.userId, 900, { Type: "New Business" });
  const plain = await service.create(admin, MAY);
  await service.create(admin, {
    ...{ ...MAY, name: "New business" },
    criteria: { field: "Type", comparator: "equal", value: "New Business" },
  });
  const [access] = await getDb()
    .select()
    .from(schema.memberAccess)
    .where(
      and(
        eq(schema.memberAccess.organizationId, admin.orgId),
        eq(schema.memberAccess.userId, one.userId),
      ),
    );
  const profile = await cloneProfile(admin, {
    sourceProfileId: access?.profileId ?? "",
    name: "No type",
  });
  await setMemberAccess(admin, { userId: one.userId, profileId: profile.id });
  await putFieldPermissions(admin, {
    ...{ profileId: profile.id, module: "Deals" },
    fields: [{ field: "Type", access: "hidden" }],
  });
  const { forecasts } = await service.overview({ ...one, accessVersion: undefined });
  expect(forecasts.map(({ id }) => id)).toEqual([plain]);
  expect((await service.overview(admin)).forecasts).toHaveLength(2);
});

it("shows no forecast of an amount to an administrator who only sees its mask", async () => {
  const { admin, service } = await setup();
  const id = await service.create(admin, MAY);
  const reader = { ...admin, accessVersion: undefined };
  expect((await service.overview(reader)).forecasts).toHaveLength(1);
  const { revision, ...off } = NO_MASKING;
  const rule = { style: "full" as const, count: null, profiles: [] };
  await saveMaskingSettings(
    reader,
    { ...off, enabled: true, fields: { Deals: { Amount: rule } } },
    revision,
  );
  expect((await service.overview(reader)).forecasts).toEqual([]);
  await expect(service.get(reader, id)).rejects.toThrow();
});

it("adds up what people propose once their superior approves it", async () => {
  const { admin, boss, one, two, service, figures } = await setup({
    ...SETTINGS,
    model: "bottom_up",
  });
  const id = await service.create(admin, MAY);
  const mine = userNode(one.userId);
  await service.proposeTarget(one, id, 300);
  expect((await figures(admin, id)).target.amount).toBeNull();
  await expect(
    service.decideTarget(one, id, { node: mine, approve: true, proposed: 300 }),
  ).rejects.toMatchObject({ code: "permission_denied" });
  // The proposal changed after the manager looked at it.
  await expect(
    service.decideTarget(boss, id, { node: mine, approve: true, proposed: 200 }),
  ).rejects.toMatchObject({ code: "conflict" });
  await service.decideTarget(boss, id, { node: mine, approve: true, proposed: 300 });
  await service.setTargets(boss, id, { [userNode(two.userId)]: 50 });
  expect((await figures(admin, id)).target.amount).toBe(350);
  await service.proposeTarget(one, id, 900);
  await service.decideTarget(boss, id, { node: mine, approve: false, proposed: 900 });
  expect((await figures(one, id)).target).toEqual({
    amount: 300,
    proposed: 900,
    status: "rejected",
  });
  await expect(service.setTargets(admin, id, { company: 5 })).rejects.toMatchObject({
    code: "permission_denied",
  });
  await service.setLocked(admin, id, true);
  await expect(service.proposeTarget(one, id, 1)).rejects.toMatchObject({ code: "conflict" });
});

it("keeps the numbers of a period from its end in the organization's zone", async () => {
  const { admin, one, two, deals, add, clock, service, start } = await setup();
  const won = add(one.userId, 100);
  const id = await service.create(admin, { ...MAY, targets: { company: 500 } });
  // Still 31 May in New York, but the organization is in Istanbul (UTC+3).
  clock.now = new Date("2026-05-31T20:59:00Z");
  expect((await service.get(admin, id)).forecast.state).toBe("active");
  clock.now = new Date("2026-05-31T21:00:00Z");
  await service.freezeDue({ ...admin });
  deals.splice(deals.indexOf(won), 1);
  add(two.userId, 777);
  // Another process, as after a restart.
  const { forecast } = await start().get(admin, id);
  expect(forecast.state).toBe("completed");
  expect(forecast.tree.figures.closed).toEqual({ count: 1, value: 100 });
  expect(forecast.tree.target.amount).toBe(500);
  expect([...forecastNodes(forecast.tree)].some((node) => node.editable)).toBe(false);
  const page = await service.deals(admin, id, { node: COMPANY_NODE, page: 1, pageSize: 10 });
  expect(page.deals).toMatchObject([{ id: won.id, value: 100 }]);
  await expect(service.setTargets(admin, id, { company: 1 })).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(service.update(admin, id, { name: "x", criteria: null })).rejects.toMatchObject({
    code: "conflict",
  });
  // A closed forecast shows no more of the hierarchy than an open one.
  expect((await service.get(one, id)).forecast.tree.id).toBe(userNode(one.userId));
});

it("makes forecasts for two years back and one ahead, once per name", async () => {
  const { admin, one, add, service } = await setup();
  add(one.userId, 40, { Closing_Date: "2024-02-10" });
  const past = await service.create(admin, {
    ...MAY,
    unit: "quarter",
    year: 2024,
    number: 1,
    targets: { company: 80 },
  });
  const { forecast } = await service.get(admin, past);
  expect(forecast).toMatchObject({ state: "completed", from: "2024-01-01", to: "2024-03-31" });
  expect(forecast.tree).toMatchObject({
    target: { amount: 80 },
    figures: { closed: { count: 1, value: 40 } },
  });
  for (const refused of [
    { ...MAY, year: 2023 },
    { ...MAY, year: 2028 },
    { ...MAY, number: 13 },
    { ...MAY, unit: "quarter" as const, number: 5 },
  ])
    await expect(service.create(admin, refused)).rejects.toMatchObject({
      fieldErrors: { number: [expect.anything()] },
    });
  await service.create(admin, MAY);
  await expect(service.create(admin, { ...MAY, name: "sales " })).rejects.toMatchObject({
    fieldErrors: { name: [expect.anything()] },
  });
  await expect(
    service.create(admin, { ...MAY, measure: "quantity", targets: { company: 1.5 } }),
  ).rejects.toMatchObject({ fieldErrors: { targets: [expect.anything()] } });
  for (let number = 0; number < 19; number++)
    await service.create(admin, { ...MAY, name: `More ${number}` });
  await expect(service.create(admin, { ...MAY, name: "Over" })).rejects.toMatchObject({
    fieldErrors: { name: [expect.anything()] },
  });
});

it("ends forecasts that another configuration or fiscal year leaves without a base", async () => {
  const { admin, clock, service } = await setup();
  const count = async () => (await service.overview(admin)).forecasts.map((item) => item.state);
  await service.create(admin, { ...MAY, number: 4 });
  await service.create(admin, MAY);
  await service.create(admin, { ...MAY, measure: "quantity" });
  // Names and stages do not touch forecasts; a new field ends those of revenue.
  const renamed = { ...SETTINGS, categories: { pipeline: "Open" }, stages: {} };
  expect(await service.previewSettings(admin, renamed)).toEqual({ deleted: 0, archived: 0 });
  await service.saveSettings(admin, renamed);
  const expected = { ...renamed, revenueField: "Expected_Revenue" as const };
  const effect = await service.previewSettings(admin, expected);
  expect(effect).toEqual({ deleted: 1, archived: 1 });
  await expect(service.saveSettings(admin, expected)).rejects.toMatchObject({ code: "conflict" });
  expect(await count()).toEqual(["active", "active", "completed"]);
  await service.saveSettings(admin, expected, effect);
  expect((await count()).sort()).toEqual(["active", "archived"]);

  // A fiscal year with other days deletes all of them, archived ones too.
  const april = { kind: "standard", startMonth: 4, yearName: "start" } as const;
  expect(await previewFiscalYear(admin, april, clock.now)).toBe(2);
  await expect(saveFiscalYear(admin, april, clock.now)).rejects.toMatchObject({
    code: "conflict",
  });
  expect((await getFiscalYear(admin.orgId)).updatedAt).toBeNull();
  await saveFiscalYear(admin, april, clock.now, 2);
  expect(await count()).toEqual([]);
  // The first quarter now begins in April; only its name depends on the year's name.
  const id = await service.create(admin, {
    ...MAY,
    measure: "quantity",
    unit: "quarter",
    number: 1,
  });
  expect((await service.get(admin, id)).forecast.from).toBe("2026-04-01");
  expect(await previewFiscalYear(admin, { ...april, yearName: "end" }, clock.now)).toBe(0);
});

it("refuses a configuration without a type, with equal names or unknown categories", async () => {
  const { admin, service } = await setup(null);
  expect((await service.overview(admin)).settings).toBeNull();
  await expect(service.create(admin, MAY)).rejects.toMatchObject({ code: "not_found" });
  for (const [field, refused] of [
    ["measure", { ...SETTINGS, revenueField: null, quantity: false }],
    ["categories", { ...SETTINGS, categories: { custom_1: "Likely", custom_2: "likely" } }],
    ["stages", { ...SETTINGS, stages: { Qualification: "custom_1" as const } }],
  ] as const)
    await expect(service.saveSettings(admin, refused)).rejects.toMatchObject({
      fieldErrors: { [field]: [expect.anything()] },
    });
});

it("keeps organizations apart", async () => {
  const here = await setup();
  const there = await setup();
  const id = await here.service.create(here.admin, MAY);
  await expect(there.service.get(there.admin, id)).rejects.toMatchObject({ code: "not_found" });
  await expect(there.service.remove(there.admin, id)).rejects.toMatchObject({ code: "not_found" });
  expect((await there.service.overview(there.admin)).forecasts).toEqual([]);
});

it("stays exact with thousands of deals", async () => {
  const { admin, boss, one, two, add, service } = await setup();
  const owners = [admin.userId, boss.userId, one.userId, two.userId];
  const cents = new Map(owners.map((owner) => [owner, 0]));
  for (let index = 0; index < 8000; index++) {
    const owner = owners[index % 4] ?? "";
    const value = (index * 7919) % 1_000_003;
    const won = index % 3 === 0;
    add(owner, value / 100, won ? {} : { Stage: "Qualification" });
    if (won) cents.set(owner, (cents.get(owner) ?? 0) + value);
  }
  const id = await service.create(admin, MAY);
  const { forecast } = await service.get(admin, id);
  for (const [owner, sum] of cents)
    expect(findNode(forecast.tree, userNode(owner))?.figures.closed?.value).toBe(sum / 100);
  const whole = [...cents.values()].reduce((sum, value) => sum + value, 0) / 100;
  expect(forecast.tree.figures.closed).toEqual({ count: 2667, value: whole });
  const last = await service.deals(admin, id, {
    node: COMPANY_NODE,
    category: "closed",
    page: 54,
    pageSize: 50,
  });
  expect(last).toMatchObject({ count: 2667, value: whole });
  expect(last.deals).toHaveLength(17);
});

it("moves stage categories kept by an earlier version to the stages, once", async () => {
  const { admin, service } = await setup();
  const category = async () =>
    (await service.stages(admin)).find(({ value }) => value === "Qualification")?.category;
  expect(await category()).toBe("pipeline");
  await withOrg(admin, (tx) =>
    tx.execute(sql`UPDATE forecast_settings SET stages = '{"Qualification":"committed"}'::jsonb
      WHERE organization_id = ${admin.orgId}`),
  );
  await service.overview(admin);
  expect(await category()).toBe("committed");
  // The stage is the only place from now on.
  expect((await service.overview(admin)).settings?.stages).toEqual({});
});

it("forecasts by territory: rows, what managers and members see, and the end of it", async () => {
  const { admin, boss, one, two, add, clock, service, figures } = await setup();
  const byTerritory = { ...SETTINGS, model: "bottom_up", hierarchy: "territories" } as const;
  await expect(service.saveSettings(admin, byTerritory)).rejects.toMatchObject({
    fieldErrors: { hierarchy: [expect.any(String)] },
  });
  const [world, north, south] = [randomUUID(), randomUUID(), randomUUID()];
  let ordinal = 0;
  const store = (kind: string, key: string, data: unknown) =>
    withOrg(admin, (tx) =>
      tx.execute(sql`INSERT INTO record_store_entries
          (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
        VALUES (${admin.orgId}, ${kind}, '', ${key}, ${JSON.stringify(data)}::jsonb, 1, ${++ordinal})
        ON CONFLICT (organization_id, kind, module, entry_key) DO UPDATE SET data = excluded.data`),
    );
  await withOrg(admin, (tx) =>
    tx.execute(sql`INSERT INTO record_store_heads (organization_id, revision) VALUES (${admin.orgId}, 1)
      ON CONFLICT DO NOTHING`),
  );
  const territory = (id: string, name: string, over: object) =>
    store("territory", id, {
      ...{ id, name, parentId: null, managerId: null, memberIds: [], permission: "read" },
      ...over,
    });
  await store("territory_settings", "settings", { active: true });
  await territory(world, "World", {});
  await territory(north, "North", {
    ...{ parentId: world, managerId: boss.userId, memberIds: [one.userId] },
  });
  await territory(south, "South", { parentId: world, memberIds: [one.userId, two.userId] });
  await service.saveSettings(admin, byTerritory);
  const at = (id: string) => ({ Territories: [id] });
  add(one.userId, 10, at(north));
  add(one.userId, 20, at(south));
  add(two.userId, 40, at(north));
  add(two.userId, 80);
  const id = await service.create(admin, MAY);
  const closed = async (ctx: OrgContext, node: string) =>
    findNode(await figures(ctx, id), node)?.figures.closed?.value;
  expect(await closed(admin, COMPANY_NODE)).toBe(150);
  expect(await closed(admin, roleNode(world))).toBe(70);
  expect(await closed(admin, roleNode(north))).toBe(50);
  expect(await closed(admin, userNode(memberOf(one.userId, north)))).toBe(10);
  expect(await closed(admin, othersNode(north))).toBe(40);
  expect(await closed(admin, UNASSIGNED_NODE)).toBe(80);

  // The manager sees the branch and nothing beside it; members their own rows.
  const branch = await figures(boss, id);
  expect(branch.id).toBe(roleNode(north));
  expect(branch.editable).toBe(false);
  expect([...forecastNodes(await figures(one, id))].map((node) => node.id).slice(1)).toEqual([
    userNode(memberOf(one.userId, north)),
    userNode(memberOf(one.userId, south)),
  ]);
  const page = { page: 1, pageSize: 10 };
  expect((await service.deals(boss, id, { node: roleNode(north), ...page })).count).toBe(2);
  await expect(service.deals(boss, id, { node: roleNode(south), ...page })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.deals(one, id, { node: roleNode(north), ...page })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.create(boss, { ...MAY, name: "Other" })).rejects.toMatchObject({
    code: "permission_denied",
  });

  // Whoever does not see the territories of a deal does not read them here.
  const [member] = await getDb()
    .select()
    .from(schema.memberAccess)
    .where(eq(schema.memberAccess.organizationId, admin.orgId))
    .then((rows) => rows.filter(({ userId }) => userId === one.userId));
  const profile = await cloneProfile(admin, {
    sourceProfileId: member?.profileId ?? "",
    name: "No territories",
  });
  await setMemberAccess(admin, { userId: one.userId, profileId: profile.id });
  const showTerritories = async (access: "hidden" | "read_only") => {
    const profileId = profile.id;
    const fields = [{ field: "Territories", access }];
    await putFieldPermissions(admin, { profileId, module: "Deals", fields });
  };
  await showTerritories("hidden");
  expect((await service.overview({ ...one, accessVersion: undefined })).forecasts).toEqual([]);
  await showTerritories("read_only");
  expect((await service.overview({ ...one, accessVersion: undefined })).forecasts).toHaveLength(1);

  // A target in one territory, answered by its manager only.
  const mine = userNode(memberOf(one.userId, north));
  await service.proposeTarget(one, id, 500, mine);
  await expect(
    service.proposeTarget(one, id, 5, userNode(memberOf(two.userId, south))),
  ).rejects.toMatchObject({ code: "permission_denied" });
  const answer = { node: mine, approve: true, proposed: 500 };
  await expect(service.decideTarget(two, id, answer)).rejects.toMatchObject({
    code: "permission_denied",
  });
  await service.decideTarget(boss, id, answer);
  expect((await figures(boss, id)).target.amount).toBe(500);

  // A closed period keeps its rows, also when somebody has left the territory.
  clock.now = new Date("2026-06-02T09:00:00Z");
  await service.freezeDue(admin);
  await territory(north, "North", { parentId: world, managerId: boss.userId });
  expect(await closed(admin, mine)).toBe(10);

  await store("territory_settings", "settings", { active: false });
  expect((await service.overview(admin)).forecasts).toEqual([]);
  await service.endTerritories(admin);
  expect((await service.overview(admin)).settings?.hierarchy).toBe("roles");
});

const TEAMS = dealTeamFields({
  ...{ layoutIds: [], preferred: false, active: true, revision: 1 },
  roles: [{ id: "r", name: "Engineer", active: true, revenue: 0, overlay: 0 }],
  ...{ splits: { revenue: true, overlay: false }, updatedBy: "u", updatedAt: "" },
});
const share = (user: string, percent: number, amount: number | null, split = "revenue") => ({
  ...{ id: `${user}:${split}`, Member: user, Team_Role: "r", Team_Access: "read" },
  ...{ Split_Type: split, Split_Percentage: percent, Split_Amount: amount },
});

it("counts the shares of a deal split, and every deal once in a total", async () => {
  const { admin, boss, one, two, rep, add, clock, service, start, figures } = await setup(
    { ...SETTINGS, split: "revenue" },
    TEAMS,
  );
  expect(await service.splitInUse(admin)).toBe("revenue");
  add(one.userId, 100, {
    Deal_Team__s: [
      { ...share(one.userId, 66.67, 66.67), Team_Role: "owner" },
      share(two.userId, 33.33, 33.33),
    ],
  });
  add(two.userId, 10, {
    ...{ Currency: "USD", Exchange_Rate: 40.5 },
    Deal_Team__s: [share(two.userId, 50, 5), share(boss.userId, 50, 5)],
  });
  // A deal without shares is its owner's, and one without an amount counts without one.
  add(one.userId, 7);
  add(one.userId, null, {
    Deal_Team__s: [share(one.userId, 40, null), share(two.userId, 60, null)],
  });
  // Overlay shares are no part of a forecast by revenue.
  add(boss.userId, 1, {
    Deal_Team__s: [share(boss.userId, 100, 1), share(one.userId, 500, 5, "overlay")],
  });
  const id = await service.create(admin, MAY);
  const check = async (reader: OrgContext, by = service) => {
    const { tree } = (await by.get(reader, id)).forecast;
    const closed = (node: string) => findNode(tree, node)?.figures.closed;
    expect(closed(userNode(one.userId))).toEqual({ count: 3, value: 73.67 });
    expect(closed(userNode(two.userId))).toEqual({ count: 3, value: 235.83 });
    expect(closed(userNode(boss.userId))).toEqual({ count: 2, value: 203.5 });
    expect(closed(roleNode(rep.id))).toEqual({ count: 4, value: 309.5 });
    expect(tree.figures.closed).toEqual({ count: 5, value: 513 });
    for (const node of forecastNodes(tree)) {
      const query = { node: node.id, category: "closed" as const, page: 1, pageSize: 50 };
      const page = await by.deals(reader, id, query);
      expect({ count: page.count, value: page.value }).toEqual(
        node.figures.closed ?? { count: 0, value: 0 },
      );
      expect(new Set(page.deals.map((deal) => deal.id)).size).toBe(page.count);
    }
  };
  await check(admin);
  const theirs = await service.deals(two, id, {
    ...{ node: userNode(two.userId), page: 1, pageSize: 50 },
  });
  expect(theirs.deals.find(({ value }) => value === 33.33)?.owner).toBe(one.userId);
  // Quantities count deals, which are their owner's.
  const quantity = await service.create(admin, { ...MAY, measure: "quantity" });
  const counted = await figures(admin, quantity);
  expect(findNode(counted, userNode(one.userId))?.figures.closed?.count).toBe(3);
  expect(findNode(counted, userNode(two.userId))?.figures.closed?.count).toBe(1);
  // The same numbers stay when the period is over.
  clock.now = new Date("2026-06-20T09:00:00Z");
  const later = start();
  expect((await later.get(admin, id)).forecast.state).toBe("completed");
  await check(admin, later);
});

it("counts a deal its reader may not open without telling what it is", async () => {
  const { admin, boss, one, two, add, clock, closedTo, service, start } = await setup(
    { ...SETTINGS, split: "revenue" },
    TEAMS,
  );
  const secret = add(admin.userId, 100, {
    Deal_Name: "Secret",
    Deal_Team__s: [
      { ...share(admin.userId, 60, 60), Team_Role: "owner" },
      share(one.userId, 40, 40),
    ],
  });
  add(two.userId, 7, { Deal_Name: "Known" });
  closedTo.set(boss.userId, [secret.id]);
  const id = await service.create(admin, MAY);
  const row = { page: 1, pageSize: 50 };
  const check = async (by = service) => {
    const { forecast } = await by.get(boss, id);
    const page = await by.deals(boss, id, { ...row, node: forecast.tree.id });
    expect([page.count, page.value]).toEqual([2, 47]);
    expect(page.deals[0]).toEqual({
      ...{ id: "", name: "", owner: "", stage: "", stageValue: "", closingDate: "" },
      ...{ category: "closed", value: 40, ownerName: null, closed: true },
    });
    expect(page.deals[1]).toMatchObject({ name: "Known", value: 7 });
    for (const text of ["Secret", secret.id, admin.userId])
      expect(JSON.stringify(page)).not.toContain(text);
    const own = await by.deals(one, id, { ...row, node: userNode(one.userId) });
    expect(own.deals).toMatchObject([{ id: secret.id, name: "Secret", value: 40 }]);
  };
  await check();
  clock.now = new Date("2026-06-20T09:00:00Z");
  await check(start());
});

it("weighs a fixed overlay amount like the deal when expected revenue counts", async () => {
  const overlay = dealTeamFields({
    ...{ layoutIds: [], preferred: false, active: true, revision: 1 },
    roles: [{ id: "r", name: "Engineer", active: true, revenue: 0, overlay: 0 }],
    ...{ splits: { revenue: true, overlay: true }, updatedBy: "u", updatedAt: "" },
  });
  const { admin, one, two, add, service, figures } = await setup(
    { ...SETTINGS, split: "overlay", revenueField: "Expected_Revenue" },
    overlay,
  );
  const fixed = { ...share(two.userId, 0, 75, "overlay"), Split_Percentage: null };
  add(one.userId, 1000, {
    ...{ Probability: 10, Expected_Revenue: 100, Currency: "USD", Exchange_Rate: 40 },
    Deal_Team__s: [share(one.userId, 50, 500, "overlay"), fixed],
  });
  const id = await service.create(admin, MAY);
  const closed = async (user: string) =>
    findNode(await figures(admin, id), userNode(user))?.figures.closed?.value;
  expect(await closed(one.userId)).toBe(2000);
  expect(await closed(two.userId)).toBe(300);
});

it("ends the revenue forecasts when what they count changes, and takes only splits that are on", async () => {
  const { admin, one, add, service, figures } = await setup(SETTINGS, TEAMS);
  add(one.userId, 100, { Deal_Team__s: [share(one.userId, 40, 40)] });
  const id = await service.create(admin, MAY);
  const quantity = await service.create(admin, { ...MAY, measure: "quantity" });
  expect((await figures(admin, id)).figures.closed).toEqual({ count: 1, value: 100 });
  expect(await service.splitInUse(admin)).toBeNull();
  await expect(
    service.saveSettings(admin, { ...SETTINGS, split: "overlay" }),
  ).rejects.toMatchObject({ fieldErrors: { split: [expect.anything()] } });
  const next: ForecastSettingsInput = { ...SETTINGS, split: "revenue" };
  const effect = await service.previewSettings(admin, next);
  expect(effect).toEqual({ deleted: 1, archived: 0 });
  await service.saveSettings(admin, next, effect);
  expect((await service.overview(admin)).forecasts.map((row) => row.id)).toEqual([quantity]);
  expect((await service.overview(admin)).splits).toEqual(["revenue"]);
});

it("follows the managers instead of the roles once they decide, and back without loss", async () => {
  const { admin, boss, one, two, rep, add, service, figures } = await setup();
  add(one.userId, 100);
  add(two.userId, 10);
  add(boss.userId, 1);
  const id = await service.create(admin, {
    ...MAY,
    targets: { [COMPANY_NODE]: 1000, [roleNode(rep.id)]: 700 },
  });
  const choose = async (kind: "roles" | "reporting") => {
    const input = { kind, unmanaged: "administrators" } as const;
    await saveHierarchy(admin, input, (await previewHierarchy(admin, input)).version);
  };
  const ids = async (ctx: OrgContext) =>
    [...forecastNodes(await figures(ctx, id))].map((node) => node.id);
  const byRole = await ids(admin);
  expect(byRole).toContain(roleNode(rep.id));
  // one leads boss, boss leads two: the opposite of the roles.
  await setMemberAccess(admin, { userId: boss.userId, reportsTo: one.userId });
  await setMemberAccess(admin, { userId: two.userId, reportsTo: boss.userId });
  await choose("reporting");
  const tree = await figures(admin, id);
  expect(findNode(tree, teamNode(one.userId))).toMatchObject({
    ...{ kind: "team", name: expect.any(String), editable: true },
    figures: { closed: { count: 3, value: 111 } },
  });
  expect(findNode(tree, teamNode(boss.userId))?.figures.closed?.value).toBe(11);
  expect(findNode(tree, roleNode(rep.id))).toBeUndefined();
  // A manager sees the own team, sets what is below it and not the own target.
  const own = await figures(boss, id);
  expect(own).toMatchObject({ id: teamNode(boss.userId), editable: false });
  expect(findNode(own, userNode(boss.userId))?.editable).toBe(false);
  expect(findNode(own, userNode(two.userId))?.editable).toBe(true);
  expect(findNode(own, userNode(one.userId))).toBeUndefined();
  // Somebody without reports sees one row.
  expect(await ids(two)).toEqual([userNode(two.userId)]);
  await choose("roles");
  expect(await ids(admin)).toEqual(byRole);
  expect(findNode(await figures(admin, id), roleNode(rep.id))?.target.amount).toBe(700);
  expect(findNode(await figures(boss, id), COMPANY_NODE)).toBeUndefined();
});
