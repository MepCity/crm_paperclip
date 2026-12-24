import type { OrgContext } from "@crm/core";
import {
  createRole,
  type HierarchySettings,
  listProfiles,
  listRoleNames,
  previewHierarchy,
  saveHierarchy,
  setMemberAccess,
} from "@crm/core/access";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { installSharerAccess } from "@crm/core/records/sharer-access";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";
import { answerQuery } from "@/server/developer/queries";
import { runReportInput } from "./definitions/reports";
import { runHomeComponents } from "./home-components";
import { memberSnapshot, shareRecord } from "./record-sharing";
import { getRecordHistoryService, getRecordService } from "./records";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const NAME = "Lighthouse";
const TASK = "Paint the tower";
type Person = Awaited<ReturnType<typeof addAccessTestMember>>;
type Module = { [method: string]: unknown };

/** By roles `above` is over the owner; by managers `lead` is, and `chief` over the lead. */
const PEOPLE = ["owner", "peer", "lead", "chief", "above", "aside"] as const;
type Name = (typeof PEOPLE)[number];

describe("a record in both hierarchies", () => {
  let db: Database;
  let admin: Awaited<ReturnType<typeof createTestOrganization>>;
  const people = {} as Record<Name, Person>;
  let deal: string;
  let peerDeal: string;
  let task: string;
  let note: string;

  const allowed = (work: Promise<unknown>) =>
    work.then(
      () => true,
      () => false,
    );
  const call = async (
    { headers }: Person,
    method: string,
    path: string,
    load: Promise<unknown>,
    params: object,
    body?: unknown,
  ) =>
    (((await load) as Module)[method] as (request: Request, context: unknown) => Promise<Response>)(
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
  const home = async (ctx: OrgContext, component: Record<string, unknown>) =>
    (
      await runHomeComponents(ctx, [
        { ...{ title: "", width: 6, height: 2, id: "x" }, ...component } as HomeComponent,
      ])
    ).x;

  const places: Record<string, (who: Person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordRead(ctx, "Deals", deal)),
    edit: ({ ctx }) => allowed(requireRecordEdit(ctx, "Deals", deal)),
    write: ({ ctx }) =>
      allowed(getRecordService(ctx).update("Deals", deal, { Next_Step: `Call ${ctx.userId}` })),
    "record over the API": async (who) => {
      const route = import("@/app/crm/v2.2/[module]/[recordId]/route");
      const params = { module: "Deals", recordId: deal };
      return (await call(who, "GET", `/crm/v2.2/Deals/${deal}`, route, params)).status === 200;
    },
    "list over the API": async (who) => {
      const route = import("@/app/crm/v2.2/[module]/bulk/route");
      const path = "/crm/v2.2/Deals/bulk?cvid=all-deals";
      return (
        await (await call(who, "POST", path, route, { module: "Deals" }, {})).text()
      ).includes(NAME);
    },
    search: async (who) => {
      const route = import("@/app/crm/v2.2/actions/search/route");
      const answer = await call(who, "POST", "/crm/v2.2/actions/search", route, {}, { text: NAME });
      return (await answer.text()).includes(deal);
    },
    report: async ({ ctx }) =>
      JSON.stringify(
        await runReportInput(ctx, {
          ...{ name: "R", description: "", module: "Deals", columns: ["Deal_Name"], folder: "" },
          ...{ criteria: null, aggregates: [], sort: null, grouping: [] },
        }),
      ).includes(NAME),
    query: async ({ ctx }) =>
      (await answerQuery(ctx, `select id from Deals where Deal_Name = '${NAME}'`, {})).rows.length >
      0,
    export: async (who) => {
      const start = await call(
        ...([who, "POST", "/crm/v2.2/Deals/actions/export"] as const),
        ...([import("@/app/crm/v2.2/[module]/actions/export/route"), { module: "Deals" }] as const),
        { fields: "all" },
      );
      const { id } = (await start.json()) as { id: string };
      const file = await call(
        ...([who, "GET", `/crm/v9/settings/exports/${id}/download`] as const),
        ...([import("@/app/crm/v9/settings/exports/[exportId]/download/route")] as const),
        { exportId: id },
      );
      return (await file.text()).includes(NAME);
    },
    "home page list": async ({ ctx }) => {
      const result = await home(ctx, { kind: "view", module: "Deals", viewId: "all-deals" });
      return result?.state === "records" && JSON.stringify(result).includes(NAME);
    },
    "dashboard number": async ({ ctx }) => {
      const result = await home(ctx, {
        ...{ kind: "dashboard", dashboardId: "org-overview", componentId: "dealsInPipeline" },
      });
      if (result?.state !== "dashboard" || result.result.state !== "ready")
        throw new Error("The number was not computed");
      return (result.result.count ?? 0) > 0;
    },
    activity: ({ ctx }) => allowed(getRecordService(ctx).get("Tasks", task)),
    note: ({ ctx }) => allowed(getRecordService(ctx).get("Notes", note)),
    history: ({ ctx }) =>
      allowed(getRecordHistoryService(ctx).list("Deals", deal, { perPage: 20 })),
    "sharing it": ({ ctx }) => allowed(getRecordService(ctx).sharing.info("Deals", deal)),
  };
  const table = async () => {
    const found: Partial<Record<Name, Record<string, boolean>>> = {};
    for (const name of PEOPLE) {
      const row: Record<string, boolean> = {};
      for (const [place, open] of Object.entries(places)) row[place] = await open(people[name]);
      found[name] = row;
    }
    return found;
  };
  const expected = (open: readonly Name[]) =>
    Object.fromEntries(
      PEOPLE.map((name) => [
        name,
        Object.fromEntries(
          // The number counts the deal of the peer too, which only the peer and some others see.
          Object.keys(places).map((place) => [place, open.includes(name)]),
        ),
      ]),
    );
  const withNumber = (rows: ReturnType<typeof expected>, also: readonly Name[]) => {
    for (const name of also) (rows[name] as Record<string, boolean>)["dashboard number"] = true;
    return rows;
  };
  const choose = async (input: HierarchySettings) =>
    saveHierarchy(admin.ctx, input, (await previewHierarchy(admin.ctx, input)).version);
  const reports = (who: Name, to: Name | null) =>
    setMemberAccess(admin.ctx, {
      userId: people[who].ctx.userId,
      reportsTo: to && people[to].ctx.userId,
    });
  const opens = (who: Name, id: string) =>
    allowed(getRecordService(people[who].ctx).get("Deals", id));

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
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
    installSharerAccess(memberSnapshot);
    admin = await createTestOrganization();
    const profile = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "standard")?.id;
    const roles = await listRoleNames(admin.ctx);
    const manager = roles.find(({ name }) => name === "Manager")?.id ?? "";
    const top = roles.find(({ name }) => name !== "Manager")?.id ?? "";
    await createRole(admin.ctx, { name: "Keeper", parentRoleId: manager });
    await createRole(admin.ctx, { name: "Harbour", parentRoleId: top });
    const role = { above: "Manager", chief: "Harbour", aside: "Harbour" } as Record<string, string>;
    for (const name of PEOPLE)
      people[name] = await addAccessTestMember(admin.ctx, {
        ...{ profile, role: role[name] ?? "Keeper" },
      });
    const make = async (who: Name, name: string) => {
      const records = getRecordService(people[who].ctx);
      const account = await records.create("Accounts", { Account_Name: `${name} Ltd` });
      return (
        await records.create("Deals", {
          ...{ Deal_Name: name, Stage: "Qualification", Closing_Date: "2027-01-01", Amount: 1000 },
          Account_Name: { module: "Accounts", id: account.id },
        } as never)
      ).id;
    };
    deal = await make("owner", NAME);
    peerDeal = await make("peer", "Buoy");
    const mine = getRecordService(people.owner.ctx);
    task = (await mine.create("Tasks", { Subject: TASK } as never)).id;
    note = (
      await mine.create("Notes", {
        ...{ Note_Title: "Plan", Note_Content: "Text", Parent_Id: { module: "Deals", id: deal } },
      } as never)
    ).id;
    // Lines can be drawn while roles decide.
    await reports("owner", "lead");
    await reports("lead", "chief");
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    installSharerAccess(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  it("is open to the roles above while roles decide, whoever reports to whom", async () => {
    expect(await table()).toEqual(withNumber(expected(["owner", "above"]), ["peer"]));
  });

  it("is open to the managers, through every level, once they decide", async () => {
    await choose({ kind: "reporting", unmanaged: "administrators" });
    expect(await table()).toEqual(withNumber(expected(["owner", "lead", "chief"]), ["peer"]));
    expect(await opens("above", peerDeal)).toBe(false);
  });

  it("follows a changed line at once", async () => {
    await reports("lead", "aside");
    expect([await opens("chief", deal), await opens("aside", deal)]).toEqual([false, true]);
    await reports("lead", "chief");
    expect([await opens("chief", deal), await opens("aside", deal)]).toEqual([true, false]);
  });

  it("gives people without a manager to the roles above when that was chosen", async () => {
    await choose({ kind: "reporting", unmanaged: "superiors" });
    expect(await opens("above", peerDeal)).toBe(true);
    expect(await opens("above", deal)).toBe(false);
    expect(await opens("chief", peerDeal)).toBe(false);
  });

  it("keeps what was shared by hand apart from the hierarchy", async () => {
    const roles = { kind: "roles", unmanaged: "administrators" } as const;
    const reporting = { kind: "reporting", unmanaged: "administrators" } as const;
    await choose(roles);
    const { owner, above, lead, peer } = people;
    const mine = getRecordService(owner.ctx);
    const account = (await mine.create("Accounts", { Account_Name: "Shipyard" })).id;
    const child = (
      await mine.create("Contacts", {
        ...{ Last_Name: "Mate", Account_Name: { module: "Accounts", id: account } },
      } as never)
    ).id;
    const share = async (by: Person, level: "read" | "read_write" = "read") => {
      const { share: before } = await getRecordService(by.ctx).sharing.info("Accounts", account);
      return shareRecord(
        by.ctx,
        "Accounts",
        account,
        {
          ...{ type: "private", revision: before?.revision ?? null },
          members: [{ kind: "user", id: peer.ctx.userId, level, related: true }],
        },
        false,
      );
    };
    const sees = async ({ ctx }: Person) => [
      await allowed(getRecordService(ctx).get("Accounts", account)),
      await allowed(getRecordService(ctx).get("Contacts", child)),
    ];
    // Whoever is over the owner shares; the manager who does not decide yet cannot.
    expect(await allowed(share(lead))).toBe(false);
    await share(above);
    expect([await sees(peer), await sees(above), await sees(lead)]).toEqual([
      [true, true],
      [true, true],
      [false, false],
    ]);
    // The person who shared loses the account, and with it the related records they opened.
    await choose(reporting);
    expect([await sees(peer), await sees(above), await sees(lead)]).toEqual([
      [true, false],
      [false, false],
      [true, true],
    ]);
    expect(await allowed(share(above))).toBe(false);
    // An entry that is saved as it was stays that of the first sharer (ADR 0054); a new one is the
    // manager's.
    await share(lead, "read_write");
    expect(await sees(peer)).toEqual([true, true]);
    // What somebody got by hand does not climb to their manager.
    await reports("peer", "aside");
    expect(await opens("aside", peerDeal)).toBe(true);
    expect(await sees(people.aside)).toEqual([false, false]);
    await reports("peer", null);
    await choose(roles);
    expect(await sees(peer)).toEqual([true, false]);
    expect(await sees(lead)).toEqual([false, false]);
  });

  it("goes back to the roles without loss", async () => {
    await choose({ kind: "roles", unmanaged: "administrators" });
    expect(await table()).toEqual(withNumber(expected(["owner", "above"]), ["peer"]));
    await choose({ kind: "reporting", unmanaged: "administrators" });
    expect(await opens("chief", deal)).toBe(true);
  });
});
