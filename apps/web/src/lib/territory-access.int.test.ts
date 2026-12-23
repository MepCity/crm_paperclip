import type { OrgContext } from "@crm/core";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import type { Territory, TerritoryInput } from "@crm/core/records/territories";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";
import { answerQuery } from "@/server/developer/queries";
import { listRecentItems, rememberRecentItem } from "@/server/recent-items";
import { runReportInput } from "./definitions/reports";
import { getFunctions } from "./functions";
import { runHomeComponents } from "./home-components";
import { getRecordService } from "./records";
import { territories } from "./territories";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const NAME = "Harbourmaster";
const place = { title: "", width: 6, height: 2 };
const input = (over: Partial<TerritoryInput>): TerritoryInput => ({
  name: "Coast",
  description: "",
  parentId: null,
  managerId: null,
  memberIds: [],
  permission: "read",
  rules: {
    Accounts: null,
    Leads: { rows: [{ field: "City", comparator: "equal", value: "Izmir" }], pattern: "1" },
    Deals: null,
  } as never,
  ...over,
});

/** Every part of the application that shows records, asked with the rights stored right now. */
describe("a record that only a territory opens", () => {
  let db: Database;
  let admin: Awaited<ReturnType<typeof createTestOrganization>>;
  let person: Awaited<ReturnType<typeof addAccessTestMember>>;
  let boss: Awaited<ReturnType<typeof addAccessTestMember>>;
  let coast: Territory;
  let top: Territory;
  let lead: string;
  let look: string;

  const allowed = (work: Promise<unknown>) =>
    work.then(
      () => true,
      () => false,
    );
  const home = async (ctx: OrgContext, component: Record<string, unknown>) =>
    (await runHomeComponents(ctx, [{ ...place, id: "x", ...component } as HomeComponent])).x;
  const ways: Record<string, (who: typeof person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordRead(ctx, "Leads", lead)),
    report: async ({ ctx }) =>
      JSON.stringify(
        await runReportInput(ctx, {
          ...{ name: "R", description: "", module: "Leads", columns: ["Last_Name"], folder: "" },
          ...{ criteria: null, aggregates: [], sort: null, grouping: [] },
        }),
      ).includes(NAME),
    query: async ({ ctx }) =>
      (await answerQuery(ctx, `select id from Leads where Last_Name = '${NAME}'`, {})).rows.length >
      0,
    function: async ({ ctx }) =>
      (await getFunctions().runForButton(ctx, { functionId: look })).result === true,
    "home page list": async ({ ctx }) => {
      const result = await home(ctx, { kind: "view", module: "Leads", viewId: "all-leads" });
      return result?.state === "records" && result.table.rowCount > 0;
    },
    "dashboard number": async ({ ctx }) => {
      const result = await home(ctx, {
        kind: "dashboard",
        dashboardId: "org-overview",
        componentId: "leadsThisMonth",
      });
      if (result?.state !== "dashboard" || result.result.state !== "ready")
        throw new Error("The number was not computed");
      return (result.result.count ?? 0) > 0;
    },
    "recent items": async ({ ctx }) => {
      const kept = await allowed(rememberRecentItem(ctx, { module: "Leads", id: lead }));
      const shown = (await listRecentItems(ctx)).some(({ id }) => id === lead);
      expect(shown).toBe(kept);
      return shown;
    },
    export: async ({ headers }) => {
      const send = async (path: string, handler: unknown, params: object, body?: unknown) =>
        (handler as (request: Request, context: unknown) => Promise<Response>)(
          new Request(new URL(path, origin), {
            method: body ? "POST" : "GET",
            headers: {
              Origin: origin,
              cookie: headers.get("cookie") ?? "",
              "X-CRM-ORG": admin.org.slug,
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          }),
          { params: Promise.resolve(params) },
        );
      const start = await import("@/app/crm/v2.2/[module]/actions/export/route");
      const job = await (
        await send(
          "/crm/v2.2/Leads/actions/export",
          start.POST,
          { module: "Leads" },
          {
            fields: "all",
          },
        )
      ).json();
      const file = await import("@/app/crm/v9/settings/exports/[exportId]/download/route");
      const answer = await send(`/crm/v9/settings/exports/${job.id}/download`, file.GET, {
        exportId: job.id,
      });
      expect(answer.status).toBe(200);
      return (await answer.text()).includes(NAME);
    },
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    // Dashboards and reports open their own restricted connection.
    vi.stubEnv("CRM_DATABASE_URL", url.toString());
    db = createDb(url.toString());
    const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
    installRecordPersistence(
      createRecordPersistence({
        repository: async () => repository,
        demoRecords: false,
        firstUser: async (ctx) => ctx.userId,
      }),
    );
    admin = await createTestOrganization();
    person = await addAccessTestMember(admin.ctx);
    boss = await addAccessTestMember(admin.ctx);
    const service = territories(admin.ctx);
    await service.start("scratch");
    await service.switchRules({ leadRules: true, dealRules: false });
    const make = async (over: Partial<TerritoryInput>) => {
      const { id } = await service.save(input(over));
      return (await service.overview()).territories.find((item) => item.id === id) as Territory;
    };
    top = await make({ name: "World", managerId: boss.ctx.userId, rules: input({}).rules });
    coast = await make({ parentId: top.id, memberIds: [person.ctx.userId] });
    lead = (
      await getRecordService(admin.ctx).create("Leads", {
        ...{ Last_Name: NAME, Company: "Port", City: "Izmir" },
      })
    ).id;
    const functions = getFunctions();
    const made = await functions.create(admin.ctx, {
      ...{ name: "Look", apiName: "look", description: "", category: "button" },
    });
    await functions.save(
      admin.ctx,
      made.id,
      {
        code: `try { return crm.get("Leads", "${lead}").id === "${lead}" } catch (e) { return false }`,
        arguments: [],
      },
      made.revision,
    );
    look = made.id;
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  const everywhere = async (who: typeof person) =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(ways).map(async ([name, open]) => [name, await open(who)] as const),
      ),
    );
  const all = (open: boolean) =>
    Object.fromEntries(Object.keys(ways).map((name) => [name, open] as const));

  it("reports by territory: as a column, a group and a condition", async () => {
    const run = (territory: string) =>
      runReportInput(admin.ctx, {
        ...{ name: "R", description: "", module: "Leads", folder: "" },
        columns: ["Last_Name", "Territories"],
        criteria: { field: "Territories", comparator: "equal", value: [territory] },
        ...{ aggregates: [], sort: null },
        grouping: [{ field: "Territories", direction: "asc" }],
      } as never);
    const found = JSON.stringify(await run(coast.id));
    expect(found).toContain(NAME);
    expect(found).toContain("Coast");
    expect(JSON.stringify(await run(top.id))).not.toContain(NAME);
  });

  it("opens everywhere for the people of the territory and closes everywhere at once", async () => {
    const outsider = await addAccessTestMember(admin.ctx);
    expect(await everywhere(person)).toEqual(all(true));
    expect(await everywhere(boss)).toEqual(all(true));
    expect(await everywhere(outsider)).toEqual(all(false));
    // A member only reads here.
    expect(await allowed(requireRecordEdit(person.ctx, "Leads", lead))).toBe(false);

    const service = territories(admin.ctx);
    await service.save(input({ parentId: top.id }), { id: coast.id, revision: coast.revision });
    expect(await everywhere(person)).toEqual(all(false));
    expect(await everywhere(boss)).toEqual(all(true));

    await service.activate(false);
    expect(await everywhere(boss)).toEqual(all(false));
  });

  it("lets only managers of users set territories up, and only in their organization", async () => {
    await expect(territories(person.ctx).overview()).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    await expect(territories(person.ctx).save(input({}))).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    const stranger = await createTestOrganization();
    expect((await territories(stranger.ctx).overview()).territories).toEqual([]);
    await expect(territories(stranger.ctx).remove(coast.id)).rejects.toThrow();
  });
});
