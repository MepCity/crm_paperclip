import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { withOrg } from "@crm/core";
import { CustomizationService } from "@crm/core/customization";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import { ValidationError } from "@crm/core/errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { InMemoryJobQueue } from "@crm/core/jobs";
import {
  createPartnerPortal,
  createPartnerPrograms,
  createPartnerRegistrations,
} from "@crm/core/partners";
import {
  createPortalAdminService,
  createPortalAuthService,
  createPortalMailJobCatalog,
  createQueuedPortalMailer,
  isPortalExposable,
  isPortalWritable,
  moduleFields,
  PARTNER_PORTAL_MODULES,
  PARTNER_PORTAL_RULES,
  type PartnerPortalModule,
  type PortalModules,
  portalCookieName,
} from "@crm/core/portals";
import { isCalculated, type RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { createTestOrganization, installTestApps } from "@crm/core/testing";
import { eq, schema } from "@crm/db";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getApprovals } from "@/lib/approvals";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService, recordWriteObserver } from "@/lib/records";
import { incentives } from "@/server/incentives";

// Merges of every module are still stored from before only some of them could be merged.
vi.mock("@crm/core/records/merge-modules", () => ({ canMergeRecords: () => true }));

/**
 * The one promise of the partner portal (ADR 0047): a partner never sees a record of anyone else,
 * by whatever way it asks. Every question goes through the real routes with a real session.
 */
const APP_URL = process.env.APP_URL ?? "http://127.0.0.1:3000";
const PASSWORD = "Partner secret 123";
type Handler = (
  request: Request,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;
type Rows = Record<PartnerPortalModule, string>;

/** Everything a portal can show of a module, and every action it can allow. */
const widest = (modules: readonly PartnerPortalModule[]): PortalModules =>
  Object.fromEntries(
    modules.map((module) => {
      const rules: readonly string[] = PARTNER_PORTAL_RULES[module];
      return [
        module,
        {
          enabled: true,
          scope: "contact" as const,
          actions: {
            view: true,
            edit: rules.includes("edit"),
            ...(rules.includes("create") ? { create: true } : {}),
          },
          fields: moduleFields(module)
            .filter(
              (field) =>
                isPortalExposable(field, module, "Partner_Contacts") &&
                !field.subform &&
                !isCalculated(field),
            )
            .map((field) => ({
              apiName: field.apiName,
              mode: isPortalWritable(field, module) ? ("edit" as const) : ("read" as const),
            })),
        },
      ];
    }),
  );
const FIRST = PARTNER_PORTAL_MODULES.filter((module) => module !== "Partner_Contacts");
const SECOND = PARTNER_PORTAL_MODULES.filter((module) => module !== "Leads");

async function setup() {
  const { ctx } = await createTestOrganization();
  await installTestApps(ctx, "prm", "incentives");
  const system = createFixtureRecordService(ctx, { system: true });
  const link = (module: string, id: string) => ({ module, id });
  /** A partner, or nobody, with one record in every module; `word` is in each of their texts. */
  const world = async (word: string, partner = true, foreignAccount?: string) => {
    const company = partner
      ? (
          await system.create("Partner_Companies", {
            Partner_Company_Name: `${word} company`,
            Partner_Status: "Qualified",
            Email: `${word}@example.test`,
          })
        ).id
      : "";
    const contact = partner
      ? (
          await system.create("Partner_Contacts", {
            Partner_Company: link("Partner_Companies", company),
            Last_Name: `${word} person`,
            Email: `${word}-person@example.test`,
          })
        ).id
      : "";
    const of: RecordInput = partner
      ? {
          Partner_Company: link("Partner_Companies", company),
          Partner_Contact: link("Partner_Contacts", contact),
        }
      : {};
    const account = (await system.create("Accounts", { Account_Name: `${word} account`, ...of }))
      .id;
    const deal = (
      await system.create("Deals", {
        Deal_Name: `${word} deal`,
        Account_Name: link("Accounts", foreignAccount ?? account),
        Stage: "Qualification",
        Closing_Date: "2027-01-31",
        ...of,
      })
    ).id;
    const lead = (
      await system.create("Leads", { Last_Name: `${word} lead`, Company: `${word} firm`, ...of })
    ).id;
    const registration = partner
      ? (
          await system.create("Deal_Registrations", {
            Registration_Name: `${word} registration`,
            Customer_Type: "New Customer",
            Customer_Company: `${word} customer`,
            Email: `${word}-customer@example.test`,
            Closing_Date: "2027-01-31",
            ...of,
          })
        ).id
      : "";
    return {
      Partner_Companies: company,
      Partner_Contacts: contact,
      Deal_Registrations: registration,
      Accounts: account,
      Deals: deal,
      Leads: lead,
    } satisfies Rows;
  };
  const tag = randomBytes(3).toString("hex");
  const words = { south: `south${tag}`, idle: `idle${tag}`, nobody: `nobody${tag}` };
  const south = await world(words.south);
  const idle = await world(words.idle);
  const nobody = await world(words.nobody, false);
  // The own deal of North sits on an account of South: not even its name may come along.
  const north = await world(`north${tag}`, true, south.Accounts);

  const mailer = createQueuedPortalMailer({
    queue: new InMemoryJobQueue(createPortalMailJobCatalog()),
    resolveSender: async () => ({ address: "sender@example.test" }),
  });
  const slug = `partners-${tag}`;
  await createPortalAdminService({ mailer, appUrl: APP_URL }).createPortal(ctx, {
    name: "Partners",
    slug,
  });
  const admin = createPortalAdminService({
    audience: "Partner_Contacts",
    mailer,
    appUrl: APP_URL,
  });
  const auth = createPortalAuthService({ mailer, appUrl: APP_URL });
  const programs = createPartnerPrograms();
  const portal = createPartnerPortal(admin);
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const tier = (n: number, name: string) => ({
    id: uuid(n),
    name,
    match: "all" as const,
    requirements: [],
  });
  const program = await programs.save(ctx, null, {
    name: "Resellers",
    description: "",
    kind: "tiered",
    cycle: "month",
    startMonth: 1,
    stayCycles: 1,
    tiers: [tier(1, "Silver"), tier(2, "Gold")],
    benefits: [],
  });
  await portal.setByTier(ctx, program, true);
  await portal.saveGroup(ctx, program, uuid(1), widest(FIRST));
  await portal.saveGroup(ctx, program, uuid(2), widest(SECOND));
  await programs.addPartners(ctx, program, uuid(1), [
    north.Partner_Companies,
    south.Partner_Companies,
    idle.Partner_Companies,
  ]);
  const session = async (contactId: string) => {
    await admin.invite(ctx, { contactId });
    const mail = [...mailer.outbox.values()].at(-1);
    const token = mail?.text.match(/#t=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
    const accepted = await auth.acceptInvitation(
      slug,
      { token, password: PASSWORD },
      { ip: `10.1.${Math.floor(Math.random() * 250)}.9` },
    );
    if (!accepted.ok) throw new Error("The invitation was not accepted");
    return `${portalCookieName(APP_URL)}=${accepted.token}`;
  };
  const cookies = {
    north: await session(north.Partner_Contacts),
    south: await session(south.Partner_Contacts),
    idle: await session(idle.Partner_Contacts),
  };
  await programs.setPartnerStatus(ctx, program, idle.Partner_Companies, "inactive");
  const call = async (
    cookie: string,
    route: string,
    params: Record<string, string>,
    {
      method = "GET",
      query = "",
      body,
      language = "en",
    }: { method?: string; query?: string; body?: unknown; language?: string } = {},
  ) => {
    const file = join(__dirname, "[slug]", route, "route.ts");
    const handler = ((await import(file)) as Record<string, Handler>)[method] as Handler;
    const answer = await handler(
      new Request(`${APP_URL}/api/portal/${slug}/x${query}`, {
        method,
        headers: {
          cookie,
          origin: new URL(APP_URL).origin,
          "accept-language": language,
          ...(method === "GET" ? {} : { "content-type": "application/json" }),
        },
        ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
      }),
      { params: Promise.resolve({ slug, ...params }) },
    );
    const text = await answer.text();
    return { status: answer.status, text, json: text ? JSON.parse(text) : null };
  };
  const LIST = "records/[module]";
  const ONE = "records/[module]/[id]";
  const RELATED = "records/[module]/[id]/[related]";
  return {
    ctx,
    system,
    programs,
    program,
    portal,
    admin,
    slug,
    mailer,
    words,
    rows: { north, south, idle, nobody },
    cookies,
    call,
    gold: uuid(2),
    silver: uuid(1),
    list: (cookie: string, module: string, query = "") => call(cookie, LIST, { module }, { query }),
    one: (cookie: string, module: string, id: string) => call(cookie, ONE, { module, id }),
    related: (cookie: string, module: string, id: string, related: string, query = "") =>
      call(cookie, RELATED, { module, id, related }, { query }),
    form: (cookie: string, module: string, query = "") =>
      call(cookie, "forms/[module]", { module }, { query }),
    create: (cookie: string, module: string, body: unknown) =>
      call(cookie, LIST, { module }, { method: "POST", body }),
    update: (cookie: string, module: string, id: string, body: unknown) =>
      call(cookie, ONE, { module, id }, { method: "PATCH", body }),
  };
}

let all: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  all = await setup();
});
/** This file asks far more often than a person does. */
const calm = () =>
  withOrg(all.ctx, (tx) =>
    tx
      .delete(schema.publicRateLimits)
      .where(eq(schema.publicRateLimits.organizationId, all.ctx.orgId)),
  );
beforeEach(calm);
const fresh = {
  Registration_Name: "Fresh",
  Customer_Type: "New Customer",
  Customer_Company: "Fresh customer",
  Email: "fresh@example.test",
  Closing_Date: "2027-02-28",
};
const ids = (json: { data: { id: string }[] }) => json.data.map((row) => row.id).sort();
const silent = (text: string) => {
  for (const word of Object.values(all.words)) expect(text).not.toContain(word);
};

describe.each([
  ["Silver", FIRST],
  ["Gold", SECOND],
] as const)("a partner of the %s group", (tier, modules) => {
  beforeAll(async () => {
    const { programs, ctx, program, rows, gold, silver } = all;
    const view = await programs.view(ctx, program);
    const company = rows.north.Partner_Companies;
    const from = view.partners.find((one) => one.companyId === company)?.tierId ?? "";
    const to = tier === "Gold" ? gold : silver;
    if (from !== to) await programs.decide(ctx, program, company, { from, to, note: "" });
  });

  it.each(modules)("lists, searches, sorts and filters only its own %s", async (module) => {
    const { cookies, rows, list, words } = all;
    const mine = await list(cookies.north, module);
    expect(mine.status, mine.text).toBe(200);
    expect(ids(mine.json)).toEqual([rows.north[module]]);
    silent(mine.text);
    for (const word of Object.values(words)) {
      const found = await list(cookies.north, module, `?search=${word}`);
      expect(ids(found.json), word).toEqual([]);
    }
    for (const [query, value] of [
      ["Partner_Company", rows.south.Partner_Companies],
      ["Account_Name", rows.south.Accounts],
      ["id", rows.south[module]],
    ]) {
      const filters = encodeURIComponent(
        JSON.stringify({ field: query, comparator: "equal", value }),
      );
      for (const extra of [
        `?filters=${filters}`,
        `?sort_by=${query}&sort_order=desc`,
        `?per_page=200&page=2`,
      ]) {
        const asked = await list(cookies.north, module, extra);
        silent(asked.text);
        if (asked.status === 200)
          expect(ids(asked.json).filter((id) => id !== rows.north[module])).toEqual([]);
      }
    }
  });

  it.each(modules)("opens, changes and follows only its own %s", async (module) => {
    const { cookies, rows, one, update, form, related, system } = all;
    const mine = await one(cookies.north, module, rows.north[module]);
    expect(mine.status).toBe(200);
    silent(mine.text);
    const missing = await one(cookies.north, module, "999999999");
    expect(missing.status).toBe(404);
    const strangers = [rows.south, rows.idle, rows.nobody].map((of) => of[module]).filter(Boolean);
    for (const id of [...strangers, "0", "../1", "__proto__"]) {
      await calm();
      const before = strangers.includes(id) ? await system.get(module, id) : null;
      for (const asked of [
        await one(cookies.north, module, id),
        await update(cookies.north, module, id, { Description: "taken" }),
        await update(cookies.north, module, id, {}),
        await form(cookies.north, module, `?id=${id}`),
        ...(await Promise.all(
          [...PARTNER_PORTAL_MODULES, "Contacts", "Notes", "Attachments"].map((child) =>
            related(cookies.north, module, id, child),
          ),
        )),
      ]) {
        expect(asked.status, `${module} ${id}`).toBe(404);
        // The same words as for a record that does not exist.
        expect(asked.text).toBe(missing.text);
      }
      if (before) expect(await system.get(module, id)).toEqual(before);
    }
    for (const child of PARTNER_PORTAL_MODULES) {
      const rows = await related(cookies.north, module, all.rows.north[module], child);
      silent(rows.text);
      if (rows.status === 200)
        expect(ids(rows.json).filter((id) => id !== all.rows.north[child])).toEqual([]);
      else expect(rows.status).toBe(404);
    }
  });

  it("finds no other module, by name or by accident", async () => {
    const { cookies, rows, list, one, create, form } = all;
    const on: readonly string[] = modules;
    const off = PARTNER_PORTAL_MODULES.filter((module) => !on.includes(module));
    for (const module of [
      ...off,
      ...["Contacts", "Cases", "Quotes", "Invoices", "Products", "Notes", "Attachments", "Users"],
      ...["leads", "constructor", "__proto__", ""],
    ])
      for (const asked of [
        await list(cookies.north, module),
        await one(cookies.north, module, rows.north.Accounts),
        await create(cookies.north, module, { Subject: "x" }),
        await form(cookies.north, module),
      ]) {
        expect(asked.status, module).toBe(404);
        silent(asked.text);
      }
  });
});

describe("a partner that registers and changes", () => {
  const deal = {
    Registration_Name: "Fresh",
    Customer_Type: "New Customer",
    Customer_Company: "Fresh customer",
    Email: "fresh@example.test",
    Closing_Date: "2027-02-28",
  };

  it("registers for its own company only and never learns what is known already", async () => {
    const { cookies, rows, create, one, system, words } = all;
    for (const extra of [
      { Partner_Company: { module: "Partner_Companies", id: rows.south.Partner_Companies } },
      { Partner_Contact: { module: "Partner_Contacts", id: rows.south.Partner_Contacts } },
      { Status: "Approved" },
      { Owner: "someone" },
      { Registered_Deal: { module: "Deals", id: rows.south.Deals } },
    ])
      expect(
        (await create(cookies.north, "Deal_Registrations", { ...deal, ...extra })).status,
        Object.keys(extra)[0],
      ).toBe(422);
    const fresh = await create(cookies.north, "Deal_Registrations", deal);
    expect(fresh.status, fresh.text).toBe(201);
    // This customer is the one South has registered already.
    const known = await create(cookies.north, "Deal_Registrations", {
      ...deal,
      Customer_Company: `${words.south} customer`,
      Email: `${words.south}-customer@example.test`,
    });
    const shape = (text: string) => Object.keys(JSON.parse(text).data ?? JSON.parse(text)).sort();
    expect([known.status, shape(known.text)]).toEqual([fresh.status, shape(fresh.text)]);
    const id = known.json.data?.id ?? known.json.id;
    expect((await system.get("Deal_Registrations", id)).fields).toMatchObject({
      Partner_Company: { id: rows.north.Partner_Companies },
      Partner_Contact: { id: rows.north.Partner_Contacts },
      Status: "Under Review",
    });
    expect((await one(cookies.south, "Deal_Registrations", id)).status).toBe(404);
  });

  it("changes its own person, not a colleague, and no field that is not for it", async () => {
    const { cookies, rows, update, system, ctx, programs, program, gold, silver } = all;
    const colleague = (
      await system.create("Partner_Contacts", {
        Partner_Company: { module: "Partner_Companies", id: rows.north.Partner_Companies },
        Last_Name: "Colleague",
        Email: "colleague@example.test",
      })
    ).id;
    const company = rows.north.Partner_Companies;
    const own = (id: string) => update(cookies.north, "Partner_Contacts", id, { Title: "Boss" });
    expect((await own(rows.north.Partner_Contacts)).status).toBe(200);
    expect((await own(colleague)).status).toBe(404);
    for (const patch of [
      { Partner_Company: { module: "Partner_Companies", id: rows.south.Partner_Companies } },
      { Owner: "someone" },
      { Email2: "x" },
    ])
      expect(
        (await update(cookies.north, "Partner_Contacts", rows.north.Partner_Contacts, patch))
          .status,
      ).toBe(422);
    expect(
      (await update(cookies.north, "Partner_Companies", company, { Partner_Status: "Qualified" }))
        .status,
    ).toBe(422);
    // A lower tier takes a module away in the running session.
    await programs.decide(ctx, program, company, { from: gold, to: silver, note: "" });
    expect((await own(rows.north.Partner_Contacts)).status).toBe(404);
  });
});

describe("a partner that tries harder", () => {
  it("tells nobody of a decision who may not see it any more", async () => {
    const { ctx, system, rows, programs, program } = all;
    const mails: string[] = [];
    const registrations = createPartnerRegistrations({
      reader: () => system,
      writer: () => system,
      mailer: {
        resolveSender: async () => ({ address: "sender@example.test" }),
        deliver: async (_, mail) => {
          mails.push(mail.to);
        },
      },
      appUrl: APP_URL,
    });
    const reject = async () => {
      const { id } = await system.create("Deal_Registrations", {
        ...fresh,
        Partner_Company: { module: "Partner_Companies", id: rows.south.Partner_Companies },
        Partner_Contact: { module: "Partner_Contacts", id: rows.south.Partner_Contacts },
      });
      const seen = (await registrations.review(ctx, id))?.seen ?? "";
      await registrations.decide(ctx, id, { approve: false, reason: "Other", comment: "", seen });
      return mails.splice(0).length;
    };
    const company = rows.south.Partner_Companies;
    expect(await reject()).toBe(1);
    await programs.setPartnerStatus(ctx, program, company, "inactive");
    expect(await reject()).toBe(0);
    await programs.setPartnerStatus(ctx, program, company, "active");
    const { id } = await system.create("Deal_Registrations", {
      ...fresh,
      Partner_Company: { module: "Partner_Companies", id: company },
      Partner_Contact: { module: "Partner_Contacts", id: rows.south.Partner_Contacts },
    });
    const move = (to: string) =>
      system.update("Partner_Contacts", rows.south.Partner_Contacts, {
        Partner_Company: { module: "Partner_Companies", id: to },
      });
    await programs.setPartnerStatus(ctx, program, rows.idle.Partner_Companies, "active");
    await move(rows.idle.Partner_Companies);
    const seen = (await registrations.review(ctx, id))?.seen ?? "";
    await registrations.decide(ctx, id, { approve: false, reason: "Other", comment: "", seen });
    expect(mails).toEqual([]);
    await move(company);
    await programs.setPartnerStatus(ctx, program, rows.idle.Partner_Companies, "inactive");
  });

  it("cannot change a decided registration or a converted lead", async () => {
    const { cookies, rows, system, update, list, ctx, programs, program, gold, silver } = all;
    const company = rows.north.Partner_Companies;
    const at = (await programs.view(ctx, program)).partners.find((p) => p.companyId === company);
    if (at?.tierId !== silver)
      await programs.decide(ctx, program, company, { from: gold, to: silver, note: "" });
    const of = {
      Partner_Company: { module: "Partner_Companies", id: company },
      Partner_Contact: { module: "Partner_Contacts", id: rows.north.Partner_Contacts },
    };
    const { id, fields } = await system.create("Deal_Registrations", { ...fresh, ...of });
    await system.decideRegistration(id, {
      seen: String(fields.Modified_Time),
      comment: "secret remark",
      reason: "Other",
    });
    expect((await update(cookies.north, "Deal_Registrations", id, { Amount: 9 })).status).toBe(422);
    expect((await list(cookies.north, "Deal_Registrations")).text).not.toContain("secret remark");
    const lead = (await system.create("Leads", { Last_Name: "Gone", Company: "G", ...of })).id;
    await system.convertLead(lead, {
      account: { create: {} },
      contact: { create: {} },
    } as never);
    const answer = await update(cookies.north, "Leads", lead, { Description: "late" });
    expect([answer.status, (await system.get("Leads", lead)).fields.Description]).toEqual([
      expect.not.stringMatching(/^5/),
      null,
    ]);
  });

  it("cannot change what is locked, whoever set the portal up", async () => {
    const { ctx, cookies, rows, system, call } = all;
    const of = {
      Partner_Company: { module: "Partner_Companies", id: rows.north.Partner_Companies },
      Partner_Contact: { module: "Partner_Contacts", id: rows.north.Partner_Contacts },
    };
    const account = { Account_Name: { module: "Accounts", id: rows.north.Accounts } };
    // The approver made the portal too, and the writes of partners carry that name.
    const process = await getApprovals().processes.create(ctx, "approval", {
      name: "Big deals",
      module: "Deals",
      trigger: "create",
      steps: [{ name: "Step", rule: "any", approvers: { kind: "users", refs: [ctx.userId] } }],
    });
    await getApprovals().processes.update(ctx, "approval", process.id, { active: true });
    const deals = createFixtureRecordService(ctx, {
      system: true,
      writeObserver: recordWriteObserver(ctx),
    });
    const waiting = await deals.create("Deals", {
      Deal_Name: "Waiting",
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
      ...account,
      ...of,
    });
    await getApprovals().processes.update(ctx, "approval", process.id, { active: false });
    const change = (module: string, id: string, language: string) =>
      call(
        cookies.north,
        "records/[module]/[id]",
        { module, id },
        { method: "PATCH", body: { Description: "taken" }, language },
      );
    const refused = async (module: string, id: string, words: Record<string, string>) => {
      for (const [language, text] of Object.entries(words)) {
        const asked = await change(module, id, language);
        expect([asked.status, asked.json.errors]).toEqual([422, { record: [text] }]);
      }
      expect((await system.get(module, id)).fields.Description).toBeNull();
    };
    await refused("Deals", waiting.id, {
      en: "This record is locked while an approval is pending.",
      tr: "Onay beklenirken bu kayıt kilitlidir.",
    });

    const member = createFixtureRecordService(ctx, {});
    await member.locking.configure("Leads", {
      manual: true,
      automatic: false,
      rules: [],
      exemptProfiles: [],
      restrictedActions: ["edit"],
      editableFields: ["Phone"],
    });
    const lead = (await system.create("Leads", { Last_Name: "Held", Company: "H", ...of })).id;
    await member.locking.lock("Leads", lead, "a secret reason");
    await refused("Leads", lead, {
      en: "This record is locked. Only the fields its lock leaves open can be changed.",
      tr: "Bu kayıt kilitli. Yalnızca kilidin açık bıraktığı alanlar değiştirilebilir.",
    });
    expect((await all.one(cookies.north, "Leads", lead)).text).not.toContain("secret reason");
    // What the lock leaves open to everybody stays open.
    expect((await all.update(cookies.north, "Leads", lead, { Phone: "1" })).status).toBe(200);
    await member.locking.remove("Leads");
  });

  it("learns from its session only what the pages show", async () => {
    const { cookies, call, slug, rows, ctx } = all;
    const { status, json, text } = await call(cookies.north, "me", {});
    expect(status).toBe(200);
    expect(Object.keys(json).sort()).toEqual(["portal", "user", "userType", "valueNames"]);
    expect(Object.keys(json.user).sort()).toEqual(["email", "name", "recordId", "recordModule"]);
    expect(json.user.recordId).toBe(rows.north.Partner_Contacts);
    expect(json.portal).toEqual({ name: "Partners" });
    expect(Object.keys(json.userType)).toEqual(["modules"]);
    for (const config of Object.values(json.userType.modules) as object[]) {
      expect(Object.keys(config).sort()).toEqual(["actions", "enabled", "fields"]);
      expect(config).toMatchObject({ enabled: true });
    }
    for (const word of ["caseOwner", "Silver", "Gold", "Resellers", slug, ctx.orgId, ctx.userId])
      expect(text).not.toContain(word);
  });

  it("meets none of the later areas", async () => {
    const { ctx, cookies, rows, system, portal, program, silver } = all;
    const { list, one, create, form, related } = all;
    await system.links.connect("Accounts", rows.north.Accounts, [
      { module: "Accounts", id: rows.south.Accounts },
    ]);
    silent((await one(cookies.north, "Accounts", rows.north.Accounts)).text);
    for (const name of [
      ...["Incentives", "Commissions", "Payouts", "Connected_Records", "Connections"],
      ...["ABM", "Abm_Segments", "Projects", "Project_Tasks", "Campaigns", "Inventory_Templates"],
    ])
      for (const asked of [
        await list(cookies.north, name),
        await one(cookies.north, name, rows.north.Accounts),
        await create(cookies.north, name, { Name: "x" }),
        await form(cookies.north, name),
        await related(cookies.north, "Accounts", rows.north.Accounts, name),
      ])
        expect(asked.status, name).toBe(404);
    // The labels of account based marketing are neither offered to a group nor open to questions.
    for (const apiName of ["ABM_RFM__s", "ABM_Segments__s", "ABM_Engagement_Score__s"]) {
      const { Accounts, ...others } = widest(FIRST);
      await expect(
        portal.saveGroup(ctx, program, silver, {
          ...others,
          Accounts: { ...Accounts, fields: [{ apiName, mode: "read" }] },
        }),
      ).rejects.toMatchObject({ code: "validation" });
      const filters = encodeURIComponent(
        JSON.stringify({ field: apiName, comparator: "is_not_empty" }),
      );
      for (const query of [`?filters=${filters}`, `?sort_by=${apiName}`])
        expect((await list(cookies.north, "Accounts", query)).status, query).toBe(422);
    }
    // Commissions are for members; the login of a partner is none.
    expect((await incentives().choices(ctx)).users.map((one) => one.id)).toEqual([ctx.userId]);
  });

  it("sees its own commissions and payouts, and nothing of plans or of others", async () => {
    const { ctx, cookies, rows, system, call, program, words } = all;
    const service = incentives();
    const [one, two] = [rows.north, rows.south];
    expect((await call(cookies.north, "commissions", {})).json).toMatchObject({ rows: [] });
    const day = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
    const id = await service.savePlan(ctx, null, {
      ...{ name: "Secret plan", code: "SECRET-1", description: "Secret terms" },
      ...{ type: "transaction", basis: "total" },
      event: {
        ...{ module: "Deals", when: "both", dateField: "Closing_Date" },
        criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as never,
        ...{ recipientField: "Partner_Company", amountField: "Amount" },
        ...{ itemsField: null, itemAmount: "Net_Total" },
      },
      adjustment: { days: 30, from: "event", clawback: { kind: "unmet" }, clawbackApproval: true },
      quota: null,
      sets: [
        {
          ...{ name: "", products: null },
          structure: { kind: "fixed", value: "percent", amount: 10, tiers: [] },
        },
      ],
      recipients: [],
      partners: { kind: "program", programId: program, tiers: [] },
      approval: {
        steps: [{ kind: "user", id: ctx.userId, mode: "any" }],
        ...{ method: "all", order: "sequential", allowSelf: false },
      },
      ...{ from: day, to: day },
    });
    await service.activate(ctx, id);
    const win = (of: typeof one, Amount: number) =>
      system.update("Deals", of.Deals, { Stage: "Closed Won", Closing_Date: day, Amount });
    await win(one, 43_210);
    await win(two, 98_760);
    await service.follow(ctx.orgId);
    for (const { id, round } of (await service.approvals(ctx, "partners")).rows)
      await service.decide(ctx, id, { round, decision: "approve", comment: "Secret comment" });
    const payment = (await service.payments(ctx, undefined, "partners")).find(
      ({ recipient }) => recipient.id === one.Partner_Companies,
    );
    await service.setPaid(ctx, [payment?.id ?? ""], { paid: true, note: "Secret note" });

    const mine = await call(cookies.north, "commissions", {});
    expect(mine.status, mine.text).toBe(200);
    expect(mine.json).toMatchObject({ count: 1, approved: 4_321, paid: 4_321, open: 0 });
    expect(mine.json.rows).toMatchObject([
      {
        ...{ amount: 4_321, state: "approved", name: expect.stringContaining("deal") },
        payouts: [{ amount: 4_321, state: "paid", paidOn: day }],
      },
    ]);
    expect(Object.keys(mine.json.rows[0]).sort()).toEqual(
      ["amount", "day", "id", "name", "payouts", "period", "state"].sort(),
    );
    silent(mine.text);
    expect(mine.text).not.toMatch(/secret|43210|98760|9876|percent|sources/i);
    expect(mine.text).not.toContain(ctx.userId);
    const theirs = await call(cookies.south, "commissions", {});
    expect(theirs.json).toMatchObject({ count: 1, approved: 9_876, paid: 0, open: 9_876 });
    expect(theirs.json.rows[0].name).toContain(words.south);
    expect((await call(cookies.north, "commissions", {}, { query: "?page=2" })).json.rows).toEqual(
      [],
    );
    expect((await call(cookies.north, "me", {})).json.commissions).toBe(true);
    // The place in the program was taken away, and the login with it.
    expect((await call(cookies.idle, "commissions", {})).status).not.toBe(200);
  });

  it("comes in once with an invitation, and only in time", async () => {
    const { ctx, system, rows, admin, mailer, slug } = all;
    const auth = createPortalAuthService({ mailer, appUrl: APP_URL });
    const invited = async (name: string) => {
      const contact = await system.create("Partner_Contacts", {
        Partner_Company: { module: "Partner_Companies", id: rows.north.Partner_Companies },
        Last_Name: name,
        Email: `${name}@example.test`,
      });
      const identity = await admin.invite(ctx, { contactId: contact.id });
      return identity.id;
    };
    const token = () => [...mailer.outbox.values()].at(-1)?.text.match(/#t=([\w-]{43})/)?.[1] ?? "";
    const accept = (link: string, now = new Date()) =>
      auth.acceptInvitation(slug, { token: link, password: PASSWORD }, { ip: "10.9.9.9", now });
    const day = 24 * 60 * 60_000;

    const late = await invited("late");
    const old = token();
    expect(await accept(old, new Date(Date.now() + 7 * day + 1000))).toMatchObject({ ok: false });
    await admin.reinvite(ctx, late);
    const renewed = token();
    expect(renewed).not.toBe(old);
    expect((await accept(old)).ok, "an older link").toBe(false);
    const twice = await Promise.all([accept(renewed), accept(renewed)]);
    expect(twice.map((one) => one.ok).sort(), "two at once").toEqual([false, true]);
    expect((await accept(renewed)).ok, "a used link").toBe(false);

    await invited("shut");
    const link = token();
    const company = rows.north.Partner_Companies;
    await all.programs.setPartnerStatus(ctx, all.program, company, "inactive");
    expect((await accept(link)).ok, "an inactive partner").toBe(false);
    await all.programs.setPartnerStatus(ctx, all.program, company, "active");
    expect((await accept(link)).ok, "the refusal has not used it up").toBe(true);
  });

  it("stays in when its company is merged into another", async () => {
    const other = await setup();
    const { ctx, rows, cookies, list, programs, program } = other;
    const records = createFixtureRecordService(ctx, {
      system: true,
      writeObserver: recordWriteObserver(ctx),
    });
    const master = await records.create("Partner_Companies", {
      Partner_Company_Name: "Whole",
      Partner_Status: "Qualified",
      Email: "whole@example.test",
    });
    const merge = (duplicate: string) =>
      records.merge("Partner_Companies", {
        masterId: master.id,
        duplicateIds: [duplicate],
        values: {},
      });
    await merge(rows.north.Partner_Companies);
    await expect
      .poll(async () => (await list(cookies.north, "Deals")).status, { timeout: 5000 })
      .toBe(200);
    expect(ids((await list(cookies.north, "Deals")).json)).toEqual([rows.north.Deals]);
    // The second one comes to the place that is there, not with its own.
    await merge(rows.south.Partner_Companies);
    expect(ids((await list(cookies.south, "Deals")).json)).toEqual(
      [rows.north.Deals, rows.south.Deals].sort(),
    );
    const { partners } = await programs.view(ctx, program);
    expect(partners.filter((one) => one.companyId === master.id)).toHaveLength(1);
  });

  it("answers strange questions without failing", async () => {
    const { cookies, list, form, update, create, rows } = all;
    for (const filters of [
      `{"group":5}`,
      `{"group":[null]}`,
      `{"field":"Owner","comparator":"equal","value":"x"}`,
      `{"field":"Deal_Name","comparator":"equal","value":{"token":"CURRENTUSER"}}`,
      `{"field":"Deal_Name","comparator":"nope","value":[]}`,
      `{"field":{"a":1},"comparator":"equal","value":1}`,
      `{"group_operator":"and","group":[]}`,
    ]) {
      const asked = await list(cookies.north, "Deals", `?filters=${encodeURIComponent(filters)}`);
      expect(asked.status, `${filters} ${asked.text}`).toBeLessThan(500);
      silent(asked.text);
    }
    expect((await form(cookies.north, "Deals", "?id=")).status).toBe(404);
    for (const body of [
      { Amount: { a: 1 } },
      { Description: ["x"] },
      { Closing_Date: "never" },
      { id: rows.south.Deals },
      { constructor: "x" },
      { Tag: "x" },
      { Locked__s: true },
    ]) {
      const asked = await update(cookies.north, "Deals", rows.north.Deals, body);
      expect([asked.status, JSON.stringify(body)]).toEqual([422, JSON.stringify(body)]);
      expect(
        (await create(cookies.north, "Deal_Registrations", { ...fresh, ...body })).status,
      ).toBe(422);
    }
  });

  it("learns not whose value it is when a field has to be unique", async () => {
    const { ctx, cookies, rows, create, system } = all;
    const port = fixtureCustomizationPort();
    const expectedRevision = (await system.getModuleProjection("Deal_Registrations")).revision;
    await new CustomizationService(ctx, port, true).execute(
      "Deal_Registrations",
      {
        expectedRevision,
        command: {
          type: "field.patch",
          fieldId: "field:Phone",
          properties: { unique: true },
        },
      },
      ["field.patch"],
    );
    await system.update("Deal_Registrations", rows.south.Deal_Registrations, {
      Phone: "+90 212 000 00 01",
    });
    const asked = await create(cookies.north, "Deal_Registrations", {
      ...fresh,
      Phone: "+90 212 000 00 01",
    });
    // That the value is taken cannot be hidden from who has to choose another; whose it is can.
    expect(asked.status).toBe(422);
    silent(asked.text);
  });

  it("keeps the session of one portal out of another, and customers out of partner modules", async () => {
    const other = await setup();
    const borrowed = await all.call(other.cookies.north, "records/[module]", { module: "Deals" });
    expect(borrowed.status).toBe(401);
    const { ctx, system, slug, list, form, one, create, rows } = other;
    const mailer = createQueuedPortalMailer({
      queue: new InMemoryJobQueue(createPortalMailJobCatalog()),
      resolveSender: async () => ({ address: "sender@example.test" }),
    });
    const customers = createPortalAdminService({ mailer, appUrl: APP_URL });
    for (const module of ["Deal_Registrations", "Partner_Companies", "Leads"])
      await expect(
        customers.createUserType(ctx, {
          name: module,
          modules: { [module]: { enabled: true, actions: { view: true }, fields: [] } },
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    const type = await customers.createUserType(ctx, {
      name: "Customers",
      modules: {
        Deals: {
          enabled: true,
          scope: "contact",
          actions: { view: true },
          fields: [{ apiName: "Deal_Name", mode: "read" }],
        },
      },
    });
    const contact = (
      await system.create("Contacts", { Last_Name: "Buyer", Email: "buyer@example.test" })
    ).id;
    await customers.invite(ctx, { contactId: contact, userTypeId: type.id });
    const token = [...mailer.outbox.values()].at(-1)?.text.match(/#t=([\w-]{43})/)?.[1] ?? "";
    const auth = createPortalAuthService({ mailer, appUrl: APP_URL });
    const accepted = await auth.acceptInvitation(
      slug,
      { token, password: PASSWORD },
      { ip: "1.1.1.1" },
    );
    if (!accepted.ok) throw new Error("not accepted");
    const again = await auth.acceptInvitation(
      slug,
      { token, password: PASSWORD },
      { ip: "1.1.1.1" },
    );
    expect(again.ok).toBe(false);
    const cookie = `${portalCookieName(APP_URL)}=${accepted.token}`;
    expect((await list(cookie, "Deals")).json.data).toEqual([]);
    for (const module of ["Deal_Registrations", "Partner_Companies", "Partner_Contacts", "Leads"])
      for (const asked of [
        await list(cookie, module),
        await one(cookie, module, rows.north.Deals),
        await form(cookie, module),
        await create(cookie, module, fresh),
      ])
        expect(asked.status, module).toBe(404);
  });
});

describe("a partner that may not come in", () => {
  const login = async (email: string) => {
    await calm();
    return (
      await all.call(
        "",
        "login",
        {},
        {
          method: "POST",
          body: { email, password: PASSWORD },
        },
      )
    ).status;
  };

  it("reaches no team module, by its name, by a record or by a group", async () => {
    const { ctx, cookies, rows, list, one, related, form, create, update, portal, program } = all;
    const { apiName: module } = await getMadeModules(ctx).createTeam({
      ...{ singular: "Team", plural: "Teams", teamspaceId: "default", folderId: null },
    });
    await addTestFields(ctx, module, [
      {
        ...{ ...fieldBase, label: "Partner", apiName: "Partner", dataType: "lookup" },
        lookup: { module: "Partner_Companies" },
      } as NewField,
    ]);
    const own = { module: "Partner_Companies", id: rows.south.Partner_Companies };
    // Not even a record that names the company of the partner.
    const { id } = await getRecordService(ctx).create(module, { Name: "Inside", Partner: own });
    const missing = await one(cookies.south, "Accounts", "999999999");
    for (const asked of [
      await list(cookies.south, module),
      await one(cookies.south, module, id),
      await form(cookies.south, module, `?id=${id}`),
      await create(cookies.south, module, { Name: "x" }),
      await update(cookies.south, module, id, { Name: "x" }),
      await related(cookies.south, "Partner_Companies", own.id, module),
      await related(cookies.south, module, id, "Deals"),
    ])
      expect([asked.status, asked.text]).toEqual([404, missing.text]);
    const page = { enabled: true, scope: "contact", actions: { view: true }, fields: [] };
    await expect(
      portal.saveGroup(ctx, program, all.gold, { [module]: page }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("shuts out an inactive partner, with its password and in its running session", async () => {
    const { cookies, list, call, words } = all;
    const wrong = await call(
      "",
      "login",
      {},
      { method: "POST", body: { email: "nobody@example.test", password: PASSWORD } },
    );
    const idle = await call(
      "",
      "login",
      {},
      { method: "POST", body: { email: `${words.idle}-person@example.test`, password: PASSWORD } },
    );
    expect([idle.status, idle.text]).toEqual([wrong.status, wrong.text]);
    for (const module of PARTNER_PORTAL_MODULES)
      expect((await list(cookies.idle, module)).status).toBe(401);
    expect((await call(cookies.idle, "me", {})).status).toBe(401);
  });

  it("follows the partner, its program, its group and its records at once", async () => {
    const { ctx, programs, program, system, rows, words, admin, portal } = all;
    const email = `${words.south}-person@example.test`;
    const open = () => login(email);
    expect(await open()).toBe(200);
    await programs.setStatus(ctx, program, "inactive");
    expect(await open()).toBe(401);
    await programs.setStatus(ctx, program, "active");
    expect(await open()).toBe(200);
    const identity = (await admin.listIdentities(ctx)).find((one) => one.email === email);
    await admin.disable(ctx, identity?.id ?? "");
    expect(await open()).toBe(401);
    await admin.enable(ctx, identity?.id ?? "");
    expect(await open()).toBe(200);
    // A program with one group for all of its partners, which nobody has saved yet.
    await portal.setByTier(ctx, program, false);
    expect(await open()).toBe(401);
    await portal.setByTier(ctx, program, true);
    expect(await open()).toBe(200);
    await programs.removePartner(ctx, program, rows.south.Partner_Companies);
    expect(await open()).toBe(401);
    await programs.addPartners(ctx, program, all.silver, [rows.south.Partner_Companies]);
    expect(await open()).toBe(200);
    await system.delete("Partner_Contacts", [rows.south.Partner_Contacts]);
    expect(await open()).toBe(401);
  });

  it("keeps customers and partners apart in the settings", async () => {
    const { ctx, admin, slug } = all;
    const customers = createPortalAdminService({});
    expect((await customers.getPortal(ctx))?.slug).toBe(slug);
    expect(await customers.listUserTypes(ctx)).toEqual([]);
    expect(await customers.listIdentities(ctx)).toEqual([]);
    const [partner] = await admin.listIdentities(ctx);
    await expect(customers.disable(ctx, partner?.id ?? "")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(admin.deletePortal(ctx)).rejects.toMatchObject({ code: "permission_denied" });
  });
});
