import type { OrgContext } from "@crm/core";
import type { HomeComponent } from "@crm/core/home-pages/model";
import type { TeamMemberInput } from "@crm/core/records/deal-team";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";
import { answerQuery } from "@/server/developer/queries";
import { forecastSource } from "@/server/forecasts/service";
import { listMailConversations } from "@/server/mail/service";
import { listRecentItems, rememberRecentItem } from "@/server/recent-items";
import { getCustomizationCoordinator } from "./customization";
import { listReportItems, runReportInput, runStoredReport } from "./definitions/reports";
import { getFunctions } from "./functions";
import { runHomeComponents } from "./home-components";
import { getRecordHistoryService, getRecordService } from "./records";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const NAME = "Harbourmaster";
const place = { title: "", width: 6, height: 2 };
type Person = Awaited<ReturnType<typeof addAccessTestMember>>;
type Module = { [method: string]: unknown };

/** Every way to a deal, asked with the rights stored right now. */
describe("a deal that only its team opens", () => {
  let db: Database;
  let admin: Awaited<ReturnType<typeof createTestOrganization>>;
  const people: Record<"reads" | "writes" | "former" | "outsider" | "owner", Person> = {} as never;
  let deal: string;
  let account: string;
  let note: string;
  let engineer: string;
  let look: string;

  const allowed = (work: Promise<unknown>) =>
    work.then(
      () => true,
      () => false,
    );
  const call = async (
    { headers }: Person,
    method: string,
    path: string,
    load: Promise<Module>,
    params: object,
    body?: unknown,
  ) =>
    ((await load)[method] as (request: Request, context: unknown) => Promise<Response>)(
      new Request(new URL(path, origin), {
        method,
        headers: {
          Origin: origin,
          cookie: headers.get("cookie") ?? "",
          "X-CRM-ORG": admin.org.slug,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      { params: Promise.resolve(params) },
    );
  const api = {
    record: () => import("@/app/crm/v2.2/[module]/[recordId]/route") as Promise<Module>,
    list: () => import("@/app/crm/v2.2/[module]/bulk/route") as Promise<Module>,
    count: () => import("@/app/crm/v2.2/[module]/actions/count/route") as Promise<Module>,
    search: () => import("@/app/crm/v2.2/actions/search/route") as Promise<Module>,
    files: () => import("@/app/crm/v2.2/[module]/[recordId]/Attachments/route") as Promise<Module>,
    team: () => import("@/app/crm/v2.1/[module]/[recordId]/Deal_Team/route") as Promise<Module>,
    export: () => import("@/app/crm/v2.2/[module]/actions/export/route") as Promise<Module>,
    download: () =>
      import("@/app/crm/v9/settings/exports/[exportId]/download/route") as Promise<Module>,
  };
  const listed = async (person: Person, module: string, view: string) => {
    const answer = await call(
      ...([person, "POST", `/crm/v2.2/${module}/bulk?cvid=${view}`, api.list()] as const),
      { module },
      {},
    );
    if (answer.status === 204) return "";
    expect(answer.status).toBe(200);
    return answer.text();
  };
  const report = {
    ...{ name: "R", description: "", module: "Deals", columns: ["Deal_Name"], folder: "" },
    ...{ criteria: null, aggregates: [], sort: null, grouping: [] },
  };
  const home = async (ctx: OrgContext, component: Record<string, unknown>) =>
    (await runHomeComponents(ctx, [{ ...place, id: "x", ...component } as HomeComponent])).x;

  const reading: Record<string, (who: Person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordRead(ctx, "Deals", deal)),
    "deals of a forecast": async ({ ctx }) =>
      (await forecastSource.readable(ctx, [deal])).has(deal),
    "record over the API": async (who) => {
      const answer = await call(who, "GET", `/crm/v2.2/Deals/${deal}`, api.record(), {
        ...{ module: "Deals", recordId: deal },
      });
      return answer.status === 200 && (await answer.text()).includes(NAME);
    },
    "list over the API": async (who) => (await listed(who, "Deals", "all-deals")).includes(NAME),
    "count over the API": async (who) => {
      const path = "/crm/v2.2/Deals/actions/count?cvid=all-deals";
      const answer = await call(who, "POST", path, api.count(), { module: "Deals" }, {});
      return ((await answer.json()) as { count: number }).count > 0;
    },
    search: async (who) => {
      const answer = await call(who, "POST", "/crm/v2.2/actions/search", api.search(), {}, {
        text: NAME,
      } as never);
      expect(answer.status).toBe(200);
      return (await answer.text()).includes(deal);
    },
    report: async ({ ctx }) => JSON.stringify(await runReportInput(ctx, report)).includes(NAME),
    query: async ({ ctx }) =>
      (await answerQuery(ctx, `select id from Deals where Deal_Name = '${NAME}'`, {})).rows.length >
      0,
    function: async ({ ctx }) =>
      (await getFunctions().runForButton(ctx, { functionId: look })).result === true,
    "home page list": async ({ ctx }) => {
      const result = await home(ctx, { kind: "view", module: "Deals", viewId: "all-deals" });
      return result?.state === "records" && result.table.rowCount > 0;
    },
    "dashboard number": async ({ ctx }) => {
      const result = await home(ctx, {
        ...{ kind: "dashboard", dashboardId: "org-overview", componentId: "dealsInPipeline" },
      });
      if (result?.state !== "dashboard" || result.result.state !== "ready")
        throw new Error("The number was not computed");
      return (result.result.count ?? 0) > 0;
    },
    "recent items": async ({ ctx }) => {
      const kept = await allowed(rememberRecentItem(ctx, { module: "Deals", id: deal }));
      const shown = (await listRecentItems(ctx)).some(({ id }) => id === deal);
      expect(shown).toBe(kept);
      return shown;
    },
    export: async (who) => {
      const start = await call(
        ...([who, "POST", "/crm/v2.2/Deals/actions/export", api.export()] as const),
        { module: "Deals" },
        { fields: "all" },
      );
      const { id } = (await start.json()) as { id: string };
      const path = `/crm/v9/settings/exports/${id}/download`;
      const file = await call(who, "GET", path, api.download(), { exportId: id });
      expect(file.status).toBe(200);
      return (await file.text()).includes(NAME);
    },
    notes: ({ ctx }) => allowed(getRecordService(ctx).get("Notes", note)),
    attachments: async (who) => {
      const path = `/crm/v2.2/Deals/${deal}/Attachments`;
      const params = { module: "Deals", recordId: deal };
      return (await call(who, "GET", path, api.files(), params)).status < 300;
    },
    mails: ({ ctx }) => allowed(listMailConversations(ctx, { module: "Deals", recordId: deal })),
    history: ({ ctx }) =>
      allowed(getRecordHistoryService(ctx).list("Deals", deal, { perPage: 20 })),
    "stage history": async ({ ctx }) =>
      (await getRecordService(ctx).readAll("DealHistory", { fields: ["Stage"] })).length > 0,
    "contact roles": async ({ ctx }) =>
      (await getRecordService(ctx).readAll("Contact_Roles", { fields: ["Contact_Role"] })).length >
      0,
    team: async (who) => {
      const path = `/crm/v2.1/Deals/${deal}/Deal_Team`;
      const params = { module: "Deals", recordId: deal };
      return (await call(who, "GET", path, api.team(), params)).status === 200;
    },
  };
  const put = (who: Person, body: object) =>
    call(
      ...([who, "PUT", `/crm/v2.2/Deals/${deal}`, api.record()] as const),
      { module: "Deals", recordId: deal },
      body,
    );
  const writing: Record<string, (who: Person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordEdit(ctx, "Deals", deal)),
    field: ({ ctx }) =>
      allowed(getRecordService(ctx).update("Deals", deal, { Next_Step: `Call ${ctx.userId}` })),
    "many records": ({ ctx }) =>
      allowed(getRecordService(ctx).massUpdate("Deals", [deal], { Next_Step: ctx.userId })),
    "field over the API": async (who) =>
      (await put(who, { data: [{ Next_Step: `Mail ${who.ctx.userId}` }] })).status === 200,
  };
  /** What a place in the team never gives. */
  const owning: Record<string, (who: Person) => Promise<boolean>> = {
    "owner in a field": ({ ctx }) =>
      allowed(getRecordService(ctx).update("Deals", deal, { Owner: ctx.userId })),
    "owner over the API": async (who) =>
      (await put(who, { data: [{ Owner: { id: who.ctx.userId } }] })).status === 200,
    "owner of many records": ({ ctx }) =>
      allowed(getRecordService(ctx).changeOwner("Deals", [deal], ctx.userId)),
    "merge with an own deal": async ({ ctx }) => {
      const records = getRecordService(admin.ctx);
      const { id } = await records.create("Deals", {
        ...{ Deal_Name: "Pier", Stage: "Qualification", Closing_Date: "2027-01-01" },
        ...{ Account_Name: { module: "Accounts", id: account }, Owner: ctx.userId },
      } as never);
      const merge = { masterId: deal, duplicateIds: [id], values: {} };
      const merged = await allowed(getRecordService(ctx).merge("Deals", merge));
      if (!merged) await records.delete("Deals", [id]);
      return merged;
    },
    team: ({ ctx }) =>
      allowed(teams(ctx).change(deal, member(people.reads, { access: "read", role: engineer }))),
    delete: ({ ctx }) => allowed(getRecordService(ctx).delete("Deals", [deal])),
  };

  const teams = (ctx: OrgContext) => {
    const service = getRecordService(ctx).dealTeams;
    if (!service) throw new Error("No deal teams");
    return service;
  };
  const member = (who: Person, over: Partial<TeamMemberInput>): TeamMemberInput => ({
    ...{ user: who.ctx.userId, role: engineer, access: "read" },
    ...over,
  });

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
    for (const name of ["reads", "writes", "former", "outsider", "owner"] as const)
      people[name] = await addAccessTestMember(admin.ctx);
    const records = getRecordService(admin.ctx);
    account = (await records.create("Accounts", { Account_Name: "Port" })).id;
    const contact = await records.create("Contacts", {
      ...{ Last_Name: "Captain", Account_Name: { module: "Accounts", id: account } },
    });
    const owner = getRecordService(people.owner.ctx);
    deal = (
      await records.create("Deals", {
        ...{ Deal_Name: NAME, Stage: "Qualification", Closing_Date: "2027-01-01", Amount: 1000 },
        ...{ Account_Name: { module: "Accounts", id: account }, Owner: people.owner.ctx.userId },
      } as never)
    ).id;
    await owner.update("Deals", deal, { Stage: "Needs Analysis" });
    note = (
      await owner.create("Notes", {
        ...{ Note_Title: "Plan", Note_Content: "Text", Parent_Id: { module: "Deals", id: deal } },
      } as never)
    ).id;
    await records.create("Contact_Roles", {
      ...{ Deal: { module: "Deals", id: deal }, Contact: { module: "Contacts", id: contact.id } },
      Contact_Role: "Evaluator",
    } as never);
    const functions = getFunctions();
    const made = await functions.create(admin.ctx, {
      ...{ name: "Look", apiName: "look", description: "", category: "button" },
    });
    await functions.save(
      admin.ctx,
      made.id,
      {
        code: `try { return crm.get("Deals", "${deal}").id === "${deal}" } catch (e) { return false }`,
        arguments: [],
      },
      made.revision,
    );
    look = made.id;

    const { layouts } = getCustomizationCoordinator().read(admin.ctx.orgId, "Deals");
    const layout = layouts.find(({ isDefault }) => isDefault);
    const settings = await teams(admin.ctx).configure(
      {
        layoutIds: [layout?.id ?? ""],
        roles: [{ name: "Engineer", active: true, revenue: 25, overlay: 0 }],
        ...{ preferred: false, splits: { revenue: true, overlay: false } },
      },
      0,
    );
    engineer = settings.roles[0]?.id ?? "";
    const { former, reads, writes } = people;
    await teams(people.owner.ctx).add(deal, [
      member(reads, {}),
      member(writes, { access: "read_write" }),
      member(former, { access: "read_write" }),
    ]);
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  const over = async (ways: typeof reading, who: Person) => {
    const found: Record<string, boolean> = {};
    // One after the other: a write must not see the state in the middle of another one.
    for (const [name, open] of Object.entries(ways)) found[name] = await open(who);
    return found;
  };
  const all = (ways: typeof reading, open: boolean) =>
    Object.fromEntries(Object.keys(ways).map((name) => [name, open]));

  it("was open to the former member before, for reading and writing", async () => {
    expect(await over(reading, people.former)).toEqual(all(reading, true));
    expect(await over(writing, people.former)).toEqual(all(writing, true));
    await teams(people.owner.ctx).remove(deal, people.former.ctx.userId);
  });

  it.each([
    ["a member who reads", "reads", [true, false, false]],
    ["a member who reads and writes", "writes", [true, true, false]],
    ["a former member", "former", [false, false, false]],
    ["an outsider", "outsider", [false, false, false]],
  ] as const)("opens for %s what the membership says", async (_name, key, [read, write, own]) => {
    expect(await over(reading, people[key])).toEqual(all(reading, read));
    expect(await over(writing, people[key])).toEqual(all(writing, write));
    expect(await over(owning, people[key])).toEqual(all(owning, own));
    // The account of the deal has rights of its own.
    expect(await allowed(getRecordService(people[key].ctx).get("Accounts", account))).toBe(false);
  });

  it("follows a change of the access at once, and nobody gives themselves more", async () => {
    const reader = people.reads;
    const self = member(reader, { access: "read_write" });
    expect(await allowed(teams(reader.ctx).change(deal, self))).toBe(false);
    expect((await put(reader, { data: [{ Deal_Team__s: [] }] })).status).not.toBe(200);
    expect(await allowed(teams(people.writes.ctx).change(deal, self))).toBe(false);
    await teams(people.owner.ctx).change(deal, self);
    expect(await over(writing, reader)).toMatchObject({ page: true, field: true });
    await teams(people.owner.ctx).change(deal, member(reader, { access: "read" }));
    expect(await over(writing, reader)).toEqual(all(writing, false));
  });

  it("reports the members and their shares, and only the deals somebody may see", async () => {
    const items = await listReportItems(people.writes.ctx);
    const find = (name: string) => items.find((item) => item.name === name)?.id ?? "";
    for (const name of ["Deals by team member", "Revenue split by team member"]) {
      const shown = JSON.stringify(await runStoredReport(people.writes.ctx, find(name)));
      expect(shown).toContain(NAME);
      expect(JSON.stringify(await runStoredReport(people.outsider.ctx, find(name)))).not.toContain(
        NAME,
      );
    }
    const split = await runStoredReport(admin.ctx, find("Revenue split by team member"));
    // 25 % each for two members and the rest for the owner.
    expect(split?.rowCount).toBe(3);
    expect(split?.notes).toEqual([]);
    expect(split?.totals).toEqual([1000]);
  });

  it("closes everywhere while team selling is off", async () => {
    await teams(admin.ctx).activate(false);
    // The team is a list of nobody then; the deal itself is closed everywhere.
    expect(await over(reading, people.writes)).toEqual(all(reading, false));
    expect((await listReportItems(admin.ctx)).some(({ name }) => /team member/.test(name))).toBe(
      false,
    );
    await teams(admin.ctx).activate(true);
    expect(await over(reading, people.writes)).toEqual(all(reading, true));
  });
});
