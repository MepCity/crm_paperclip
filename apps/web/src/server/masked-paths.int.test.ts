import { glob, readFile } from "node:fs/promises";
import path from "node:path";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putModuleDefaults, throughChannel } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { setClientCodeEnabled } from "@crm/core/client-code";
import { outgoingFields } from "@crm/core/compliance";
import type { ReportInput } from "@crm/core/definitions";
import { DEFAULT_PAGE } from "@crm/core/inventory-templates/model";
import { mergeToken } from "@crm/core/mail/merge";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { type MaskingInput, NO_MASKING } from "@crm/core/masking/model";
import type { Criteria } from "@crm/core/records";
import {
  addAccessTestMember,
  createTestOrganization,
  installTestApps,
  setTestMailSending,
} from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getTransferService } from "@/lib/api/transfer-route";
import { getApprovals } from "@/lib/approvals";
import { answerCall, getClientScripts } from "@/lib/client-code";
import { runReportInput } from "@/lib/definitions/reports";
import { getFeedService } from "@/lib/feeds";
import { getFunctions } from "@/lib/functions";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { getPageRecords, getRecordHistoryService, getRecordService } from "@/lib/records";
import { customLinks } from "./custom-actions/service";
import { backups } from "./data-admin/backups";
import { answerQuery } from "./developer/queries";
import { fillTemplate } from "./inventory-templates/fill";
import { recordTexts } from "./mail/templates";
import { sortOut } from "./mass-mail/service";

// Every way the application hands out the values of a record, asked by a person who may see the
// masked ones and by one who may not (ADR 0053). The values occur nowhere else, so one that turns
// up in an answer got out.

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../app/crm");
const PHONE = "+905417008919";
const OLD_PHONE = "+905417008111";
const EMAIL = "gizem.sakli@maskeli.example";
const REVENUE = 73_519_846;
const SECRETS = [PHONE, OLD_PHONE, "7008919", "7008111", "gizem.sakli", String(REVENUE)];
const found = (text: string) => SECRETS.filter((secret) => text.includes(secret));

type Person = { ctx: OrgContext; headers: Headers | HeadersInit };
let owner: Person;
let trusted: Person;
let denied: Person;
let id: string;
let script: string;
let link: string;
let profiles: { trusted: string; denied: string; admin: string };

const rules = (): MaskingInput["fields"] => {
  const open = { profiles: [profiles.trusted, profiles.admin] };
  const email = { style: "email_name" as const, count: null, ...open };
  const full = { style: "full" as const, count: null, ...open };
  const phone = { style: "last" as const, count: 7, ...open };
  return {
    Leads: { Phone: phone, Email: email, Annual_Revenue: full },
    Contacts: { Phone: phone, Email: email },
    Accounts: { Phone: phone, Annual_Revenue: full },
  };
};
async function mask(changes: Partial<MaskingInput> = {}) {
  const { revision: _, ...off } = NO_MASKING;
  await saveMaskingSettings(
    owner.ctx,
    { ...off, enabled: true, fields: rules(), ...changes },
    (await maskingSettings(owner.ctx)).revision,
  );
}

async function request(
  who: Person,
  file: string,
  params: Record<string, string>,
  {
    method,
    body,
    query = "",
    program = false,
  }: { method?: string; body?: unknown; query?: string; program?: boolean } = {},
) {
  const route = await import(/* @vite-ignore */ path.join(APP, file, "route.ts"));
  const headers = new Headers(who.headers);
  headers.set("X-CRM-ORG", owner.ctx.orgSlug);
  headers.set("Origin", origin);
  if (!program) headers.set("Sec-Fetch-Site", "same-origin");
  const verb = method ?? (body === undefined ? "GET" : "POST");
  const response: Response = await route[verb](
    new Request(`${origin}/crm/v2.2/x${query}`, {
      method: verb,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: response.status, text: await response.text() };
}
const leads = { module: "Leads" };
const RECORD = "v2.2/[module]/[recordId]";
const read = (who: Person, program = false) =>
  request(who, RECORD, { ...leads, recordId: id }, { program });

beforeAll(async () => {
  const org = await createTestOrganization();
  await installTestApps(org.ctx, "prm", "incentives", "abm");
  // A request knows the version of the rights it began with; this one outlives several.
  owner = { ctx: { ...org.ctx, accessVersion: undefined }, headers: org.admin.headers };
  const all = await listProfiles(org.ctx);
  const standard = all.find((row) => row.kind === "standard")?.id as string;
  const clone = async (name: string) =>
    (await cloneProfile(org.ctx, { sourceProfileId: standard, name })).id;
  profiles = {
    trusted: await clone("Trusted"),
    denied: await clone("Denied"),
    admin: all.find((row) => row.kind === "administrator")?.id as string,
  };
  const person = (profile: string) => addAccessTestMember(org.ctx, { profile });
  trusted = await person(profiles.trusted);
  denied = await person(profiles.denied);
  const records = getRecordService(org.ctx);
  ({ id } = await records.create("Leads", {
    Last_Name: "Maskelioğlu",
    Company: "Maskeli AŞ",
    Phone: OLD_PHONE,
    Email: EMAIL,
    Annual_Revenue: REVENUE,
    Owner: denied.ctx.userId,
  }));
  await records.update("Leads", id, { Phone: PHONE });
  // Its duplicate, without anything to hide.
  await records.create("Leads", { Last_Name: "Second", Company: "Maskeli AŞ" });
  await setClientCodeEnabled(org.ctx, true);
  script = (
    await getClientScripts().create(org.ctx, {
      ...{ name: "Reader", description: "", module: "Leads", page: "detail" },
      ...{ event: "load", field: null, code: "return;" },
    })
  ).id;
  link = await customLinks().create(org.ctx, "Leads", {
    ...{ name: "Outside", description: "", encoding: "UTF-8" as const },
    url: `https://example.com/?n=${mergeToken("Leads", "Last_Name")}&p=${mergeToken("Leads", "Phone")}`,
    profileIds: Object.values(profiles),
  });
  await mask();
  // The record has to be within reach, or a path would pass by refusing.
  await putModuleDefaults(org.ctx, {
    defaults: [{ module: "Leads", level: "public_read_write_delete" }],
  });
}, 120_000);

const report = (more: Partial<ReportInput> = {}): ReportInput => ({
  ...{ name: "Leads", description: "", folder: "", module: "Leads" },
  columns: ["Last_Name", "Phone", "Email", "Annual_Revenue"],
  ...{ criteria: null, grouping: [], aggregates: [], sort: null },
  ...more,
});
const view = async (who: Person) =>
  (await getRecordService(who.ctx).listViews("Leads")).find((row) => row.isDefault)?.id as string;
const phoneIs: Criteria = { field: "Phone", comparator: "equal", value: PHONE };
const history = async (who: Person) => {
  const page = await getRecordHistoryService(who.ctx).list("Leads", id, {
    ...{ perPage: 50, pageToken: null, modules: [], actorId: null },
    ...{ from: null, to: null, sources: [] },
  } as never);
  return JSON.stringify(page);
};
const exported = async ({ ctx }: Person) => {
  const service = getTransferService();
  const job = await service.runExport(ctx, { module: "Leads", fields: "all" });
  return new Response((await service.downloadExport(ctx, job.id)).body).text();
};
const inFunction = async (who: Person) => {
  const made = await getFunctions().create(owner.ctx, {
    ...{ name: `F ${Math.random()}`, apiName: `f_${Math.random().toString(36).slice(2)}` },
    ...{ description: "", category: "button" },
  });
  const code = `return crm.get("Leads", "${id}");`;
  const fn = await getFunctions().save(owner.ctx, made.id, { code, arguments: [] }, made.revision);
  return JSON.stringify(
    await getFunctions().runForButton(who.ctx, {
      functionId: fn.id,
      record: { module: "Leads", id },
    }),
  );
};

/** `page` offers to lift the masks, `open` gives the values, `closed` gives them to nobody. */
const PATHS: [string, "page" | "open" | "closed", (who: Person) => Promise<string>][] = [
  ["the record page", "page", async (who) => (await read(who)).text],
  [
    "a list",
    "page",
    async (who) =>
      (
        await request(who, "v2.2/[module]/bulk", leads, {
          body: {},
          query: `?cvid=${await view(who)}&fields=Phone,Email,Annual_Revenue`,
        })
      ).text,
  ],
  [
    "the global search",
    "page",
    async (who) =>
      (await request(who, "v2.2/actions/search", {}, { body: { text: "Maskelioğlu" } })).text,
  ],
  [
    "duplicates",
    "page",
    async (who) =>
      (
        await request(who, "v2.2/[module]/actions/duplicate_groups", leads, {
          body: { fields: ["Company"] },
        })
      ).text,
  ],
  ["a report", "page", async ({ ctx }) => JSON.stringify(await runReportInput(ctx, report()))],
  [
    "a report grouped by the field",
    "page",
    async ({ ctx }) =>
      JSON.stringify(
        await runReportInput(
          ctx,
          report({ grouping: [{ field: "Phone", direction: "asc" }] as ReportInput["grouping"] }),
        ),
      ),
  ],
  ["the API", "open", async (who) => (await read(who, true)).text],
  [
    "a query",
    "open",
    async ({ ctx }) =>
      JSON.stringify(
        await answerQuery(
          ctx,
          "select Phone, Email, Annual_Revenue from Leads where Company = 'Maskeli AŞ'",
          {},
        ),
      ),
  ],
  ["an export", "open", exported],
  ["the timeline", "page", history],
  [
    "the feed",
    "page",
    async ({ ctx }) => JSON.stringify(await getFeedService(ctx).listForRecord("Leads", id, {})),
  ],
  [
    "a client script",
    "open",
    async ({ ctx }) =>
      JSON.stringify(
        await answerCall(ctx, {
          source: { kind: "script", id: script },
          request: ["get", "Leads", id],
        }),
      ),
  ],
  ["a function", "open", inFunction],
  [
    "a custom link",
    "open",
    async (who) =>
      (
        await request(
          who,
          "v2.2/settings/custom_links/[linkId]/open",
          { linkId: link },
          { body: { record_id: id }, query: "?module=Leads" },
        )
      ).text,
  ],
  [
    "a template",
    "closed",
    async ({ ctx }) =>
      JSON.stringify(
        await recordTexts(
          ctx,
          "Leads",
          await getRecordService(ctx).get("Leads", id),
          new Set(["Leads.Phone", "Leads.Email", "Leads.Annual_Revenue"]),
          DEFAULT_FORMAT,
        ).then((texts) => [...texts]),
      ),
  ],
  [
    "a document or letter, with fields of a linked record",
    "closed",
    async ({ ctx }) => {
      const records = getRecordService(owner.ctx);
      const account = await records.create("Accounts", {
        ...{ Account_Name: "Maskeli AŞ", Phone: PHONE, Annual_Revenue: REVENUE },
        Owner: ctx.userId,
      });
      const { id: contact } = await records.create("Contacts", {
        ...{ Last_Name: "Maskelioğlu", Phone: PHONE, Owner: ctx.userId },
        // An address belongs to one contact only.
        Email: `${ctx.userId}.${EMAIL}`,
        Account_Name: { module: "Accounts", id: account.id },
      });
      const html = ["Last_Name", "Phone", "Email"]
        .map((name) => mergeToken("Contacts", name))
        .concat(mergeToken("Contacts__Account_Name", "Phone"))
        .join("|");
      const document = await throughChannel("export", async () =>
        fillTemplate(ctx, {
          module: "Contacts",
          record: await getRecordService(ctx).get("Contacts", contact),
          definition: { kind: "html", page: DEFAULT_PAGE, numbers: false, html },
          hasLogo: false,
        }),
      );
      await records.delete("Contacts", [contact]);
      await records.delete("Accounts", [account.id]);
      return JSON.stringify(document);
    },
  ],
  [
    "a webhook",
    "closed",
    async ({ ctx }) =>
      JSON.stringify(
        await outgoingFields(
          ctx,
          "Leads",
          await getRecordService(owner.ctx).get("Leads", id),
          "external",
        ),
      ),
  ],
  [
    "a message of a rule",
    "closed",
    async ({ ctx }) =>
      JSON.stringify(
        await outgoingFields(ctx, "Leads", await getRecordService(owner.ctx).get("Leads", id)),
      ),
  ],
];

describe("a value behind a mask", () => {
  it.each(PATHS)("does not leave by %s for somebody who may not see it", async (name, _, ask) => {
    const answer = await ask(denied);
    expect(found(answer)).toEqual([]);
    // The answer is about the record, so that the path did not pass by saying nothing.
    if (!["the timeline", "the feed", "a template", "a query"].includes(name))
      expect(answer).toMatch(/Maskeli|\*{3}/);
  });

  it.each(PATHS)("%s: somebody who may see it", async (_name, expected, ask) => {
    const answer = await ask(trusted);
    if (expected === "open") expect(found(answer)).not.toEqual([]);
    else expect(found(answer)).toEqual([]);
  });

  it("is what everybody gets while nothing is masked", async () => {
    await mask({ enabled: false });
    expect(found((await read(denied)).text)).toEqual([
      PHONE,
      "7008919",
      "gizem.sakli",
      `${REVENUE}`,
    ]);
    await mask();
  });
});

it("pages read records with their masks on, also for somebody who may lift them", async () => {
  // These read no fields of a record: settings, a currency, and the figures of whole segments.
  const plain = /\/(settings|abm)\/|motivator\/\[gameId\]\/page/;
  const found: string[] = [];
  for await (const file of glob("**/page.tsx", { cwd: APP }))
    if (
      !plain.test(`/${file}`) &&
      (await readFile(path.join(APP, file), "utf8")).includes("getRecordService(")
    )
      found.push(file);
  expect(found).toEqual([]);
});

it("a page that reads every record of a module gets them with their masks on", async () => {
  const records = [...(await getPageRecords(trusted.ctx).scan("Leads"))];
  expect(records.some((record) => record?.id === id)).toBe(true);
  expect(found(JSON.stringify(records))).toEqual([]);
});

describe("lifting a mask", () => {
  const lift = (who: Person, fields: string[], more: { program?: boolean } = {}) =>
    request(who, "v2.2/[module]/actions/unmask", leads, { body: { ids: [id], fields }, ...more });

  it("gives the value to whoever may see it and notes who asked", async () => {
    const answer = await lift(trusted, ["Phone", "Annual_Revenue"]);
    expect(JSON.parse(answer.text)).toEqual({
      data: [{ id, fields: { Phone: PHONE, Annual_Revenue: REVENUE } }],
    });
    const log = await listAudit(owner.ctx, { entity: "setting:field_masking" });
    const entry = JSON.stringify(log);
    expect(entry).toContain("revealed");
    expect(entry).toContain(trusted.ctx.userId);
    expect(entry).toContain("Maskelioğlu · ");
    expect(found(entry)).toEqual([]);
  });

  it("keeps the note when the record is deleted", async () => {
    const { id } = await getRecordService(owner.ctx).create("Leads", {
      ...{ Last_Name: "Silinecek", Company: "K", Phone: PHONE },
    });
    const body = { ids: [id], fields: ["Phone"] };
    const lift = "v2.2/[module]/actions/unmask";
    const answer = await request(trusted, lift, { module: "Leads" }, { body });
    expect(answer.text).toContain(PHONE);
    await getRecordService(owner.ctx).delete("Leads", [id]);
    const log = await listAudit(owner.ctx, { entity: "setting:field_masking" });
    expect(JSON.stringify(log)).toContain("Silinecek");
  });

  it("refuses everybody else, and fields without a mask", async () => {
    expect((await lift(denied, ["Phone"])).status).toBe(403);
    expect((await lift(trusted, ["Phone", "Company"])).status).toBe(403);
  });
});

describe("asking about a masked value", () => {
  const queries: [string, (who: Person) => Promise<unknown>][] = [
    [
      "a filter",
      async ({ ctx }) =>
        getRecordService(ctx).list("Leads", {
          viewId: await view({ ctx } as Person),
          ...{ page: 1, perPage: 10, filters: phoneIs },
        }),
    ],
    [
      "a sort",
      async ({ ctx }) =>
        getRecordService(ctx).list("Leads", {
          viewId: await view({ ctx } as Person),
          ...{ page: 1, perPage: 10, sort: { field: "Annual_Revenue", order: "asc" as const } },
        }),
    ],
    ["a query", ({ ctx }) => answerQuery(ctx, `select id from Leads where Phone = '${PHONE}'`, {})],
    ["duplicates", ({ ctx }) => getRecordService(ctx).findDuplicateGroups("Leads", ["Phone"])],
  ];
  it.each(queries)("%s is refused to whoever only sees the mask", async (_name, ask) => {
    await expect(ask(trusted)).resolves.toBeDefined();
    await expect(ask(denied)).rejects.toThrow();
  });

  it("the search does not find a record by it", async () => {
    const hits = async (who: Person, text: string) =>
      (await getRecordService(who.ctx).search({ text })).flatMap(({ records }) => records).length;
    expect(await hits(trusted, PHONE)).toBe(1);
    expect(await hits(denied, PHONE)).toBe(0);
    expect(await hits(denied, "Maskelioğlu")).toBe(1);
  });

  it("a report neither filters, groups nor adds up by it", async () => {
    const filtered = await runReportInput(denied.ctx, report({ criteria: phoneIs }));
    expect(filtered.rowCount).toBe(0);
    expect(filtered.notes).toContain("hiddenFilter");
    const added = await runReportInput(
      denied.ctx,
      report({ aggregates: [{ field: "Annual_Revenue", function: "sum" }] }),
    );
    expect(added.aggregates).toEqual([]);
    expect(added.rows.map(({ values }) => values[1])).toContain("+90541*******");
  });
});

describe("writing beside a mask", () => {
  it("keeps the value when somebody saves another field", async () => {
    const shown = JSON.parse((await read(denied)).text).data[0];
    const answer = await request(
      denied,
      RECORD,
      { ...leads, recordId: id },
      {
        method: "PUT",
        body: { data: [{ Phone: shown.Phone, Email: shown.Email, Company: "Maskeli AŞ" }] },
      },
    );
    expect(answer.status).toBe(200);
    expect(found(answer.text)).toEqual([]);
    const { fields } = await getRecordService(owner.ctx).get("Leads", id);
    expect(fields).toMatchObject({ Phone: PHONE, Email: EMAIL });
  });
});

describe("the ways out", () => {
  const api = async (who: Person) => (await read(who, true)).text;
  it("follow their own preference", async () => {
    const { exits } = NO_MASKING;
    await mask({ exits: { ...exits, api: "masked", export: "restrict" } });
    expect(found(await api(trusted))).toEqual([]);
    const file = await exported(trusted);
    expect(found(file)).toEqual([]);
    expect(file.split("\n")[0]).not.toContain("Phone");
    // The pages do not follow them.
    expect((await read(trusted)).text).toContain('"Phone"');
    await mask({ exits: { ...exits, api: "unmasked" } });
    expect(found(await api(denied))).toContain(PHONE);
    await mask();
  });

  it("a backup is only for people who see every value", async () => {
    await expect(backups.start(owner.ctx)).resolves.toBeTypeOf("string");
    const masked = Object.fromEntries(
      Object.entries(rules()).map(([module, own]) => [
        module,
        Object.fromEntries(
          Object.entries(own).map(([name, rule]) => [name, { ...rule, profiles: [] }]),
        ),
      ]),
    );
    await mask({ fields: masked });
    await expect(backups.start(owner.ctx)).rejects.toThrow(/unmasked/);
    await mask();
  });

  it("gives a program inside an export the stricter rule", async () => {
    const { exits } = NO_MASKING;
    await mask({ exits: { ...exits, api: "unmasked", export: "permission" } });
    const text = await throughChannel("api", () => exported(denied));
    expect(found(text)).toEqual([]);
    await mask();
  });
});

describe("copies and files", () => {
  it("a copy takes the values its maker could not see, and nothing else stores a mask", async () => {
    const shown = JSON.parse((await read(denied)).text).data[0];
    const { Phone, Email } = shown;
    const create = (more: object) =>
      request(denied, "v2.2/[module]", leads, {
        body: { data: [{ Last_Name: "Copy", Company: "Kopya", Phone, Email }], ...more },
      });
    const copy = await create({ clone_from: id });
    expect(copy.status).toBeLessThan(300);
    expect(found(copy.text)).toEqual([]);
    const groups = await getRecordService(owner.ctx).search({ text: "Kopya" });
    const copies = groups.flatMap(({ records }) => records);
    expect(copies.map(({ fields }) => [fields.Phone, fields.Email])).toEqual([[PHONE, EMAIL]]);
    const refused = await create({});
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.text).not.toContain("SUCCESS");
  });

  it("an approver sees the mask, with or without a right to the record", async () => {
    const approvals = getApprovals();
    const process = await approvals.processes.create(owner.ctx, "review", {
      ...{ name: "Check", module: "Leads", trigger: "create" },
      steps: [
        {
          ...{ name: "Step", rule: "any" },
          approvers: { kind: "users", refs: [denied.ctx.userId, trusted.ctx.userId] },
        },
      ],
      reviewFields: ["Company", "Phone", "Email", "Annual_Revenue"],
    });
    await approvals.processes.update(owner.ctx, "review", process.id, { active: true });
    await getRecordService(owner.ctx).create("Leads", {
      ...{ Last_Name: "Waiting", Company: "Bekleyen", Phone: PHONE, Annual_Revenue: REVENUE },
    });
    for (const { ctx } of [denied, trusted]) {
      const { items } = await approvals.listQueue(ctx, { type: "review" });
      const detail = JSON.stringify(await approvals.detail(ctx, items[0]?.id as string));
      expect(detail).toContain("+90541*******");
      expect(found(detail)).toEqual([]);
    }
  });
});

it("a mass e-mail has no address for somebody who only sees the mask of it", async () => {
  const verdict = async ({ ctx }: Person) => {
    const { id: contact } = await getRecordService(owner.ctx).create("Contacts", {
      ...{ Last_Name: "Toplu", Email: `${ctx.userId}.toplu.${EMAIL}`, Owner: ctx.userId },
    });
    return [...(await sortOut(ctx, "Contacts", [contact])).values()];
  };
  await setTestMailSending(owner.ctx);
  expect(await verdict(denied)).toEqual([{ skip: "no_address" }]);
  // Development writes to one test address alone, which is asked only when there is an address.
  expect(await verdict(trusted)).toEqual([{ skip: "test_only" }]);
});
