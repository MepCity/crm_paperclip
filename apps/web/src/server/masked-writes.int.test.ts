import path from "node:path";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putModuleDefaults } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { type MaskingInput, NO_MASKING } from "@crm/core/masking/model";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getTransferService } from "@/lib/api/transfer-route";
import { getRecordService } from "@/lib/records";

// What a mask may never do: end up as the value, or be lifted without a trace (ADR 0053).

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const APP = path.resolve(__dirname, "../app/crm");
const VALUES = {
  Seen_Amount: 73_519_846,
  Seen_Text: "gizli-metin",
  Seen_Phone: "+905417008919",
  Seen_Day: "2031-05-17",
  Seen_At: "2031-05-17T09:17:00.000Z",
  Seen_Count: "735198461",
  Seen_Share: 12.5,
};
/** Fields of their own, because a conversion copies none of them. */
const ADDED = {
  Seen_Amount: "currency",
  Seen_Text: "text",
  Seen_Phone: "phone",
  Seen_Day: "date",
  Seen_At: "datetime",
  Seen_Count: "bigint",
  Seen_Share: "double",
};

type Person = { ctx: OrgContext; headers: Headers | HeadersInit };
let owner: Person;
let trusted: Person;
let denied: Person;
let admin: string;
let open: string;

async function mask(fields: MaskingInput["fields"], enabled = true) {
  const { revision: _, ...off } = NO_MASKING;
  await saveMaskingSettings(
    owner.ctx,
    { ...off, enabled, fields },
    (await maskingSettings(owner.ctx)).revision,
  );
}
async function customize(command: Record<string, unknown>, module = "Leads") {
  const { CustomizationService } = await import("@crm/core/customization");
  const { fixtureCustomizationPort } = await import(
    "@crm/core/records/fixture/metadata-projection"
  );
  const port = fixtureCustomizationPort();
  await new CustomizationService(owner.ctx, port, true).execute(
    module,
    { expectedRevision: port.revision(owner.ctx.orgId, module), command } as never,
    [command.type] as never,
  );
}
const full = () => ({ style: "full" as const, count: null, profiles: [open, admin] });

async function request(
  who: Person,
  file: string,
  params: Record<string, string>,
  { method, body, program = false }: { method?: string; body?: unknown; program?: boolean } = {},
) {
  const route = await import(/* @vite-ignore */ path.join(APP, file, "route.ts"));
  const headers = new Headers(who.headers);
  headers.set("X-CRM-ORG", owner.ctx.orgSlug);
  headers.set("Origin", origin);
  if (!program) headers.set("Sec-Fetch-Site", "same-origin");
  const verb = method ?? (body === undefined ? "GET" : "POST");
  const response: Response = await route[verb](
    new Request(`${origin}/crm/v2.2/x`, {
      method: verb,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: response.status, text: await response.text() };
}
const RECORD = "v2.2/[module]/[recordId]";

beforeAll(async () => {
  const org = await createTestOrganization();
  owner = { ctx: { ...org.ctx, accessVersion: undefined }, headers: org.admin.headers };
  const all = await listProfiles(org.ctx);
  const standard = all.find((row) => row.kind === "standard")?.id as string;
  admin = all.find((row) => row.kind === "administrator")?.id as string;
  open = (await cloneProfile(org.ctx, { sourceProfileId: standard, name: "Open" })).id;
  trusted = await addAccessTestMember(org.ctx, { profile: open });
  denied = await addAccessTestMember(org.ctx, { profile: standard });
  for (const [apiName, dataType] of Object.entries(ADDED))
    await customize({
      ...{ type: "field.create", placed: true },
      field: {
        ...{ apiName, label: apiName, dataType, massUpdate: true },
        ...{ required: false, readOnly: false, unique: false },
        views: { view: true, create: true, edit: true, quickCreate: true },
      },
    });
  await putModuleDefaults(org.ctx, {
    defaults: ["Leads", "Accounts", "Deals", "Products", "Calls"].map((module) => ({
      module,
      level: "public_read_write_delete" as const,
    })),
  } as never);
}, 120_000);

describe("a stand-in value that comes back", () => {
  const mine = () =>
    Object.fromEntries(Object.keys(VALUES).map((name) => [name, full()])) as Record<
      string,
      ReturnType<typeof full>
    >;
  const make = async (Last_Name: string) =>
    (await getRecordService(owner.ctx).create("Leads", { ...VALUES, Last_Name, Company: "K" })).id;
  const stored = async (id: string) => (await getRecordService(owner.ctx).get("Leads", id)).fields;

  it("is kept off the record: the answer of the API sent back whole", async () => {
    const id = await make("Kapalı");
    await mask({ Leads: mine() });
    const params = { module: "Leads", recordId: id };
    const shown = JSON.parse((await request(denied, RECORD, params, { program: true })).text);
    const sent = Object.fromEntries(Object.keys(VALUES).map((name) => [name, shown.data[0][name]]));
    const answer = await request(denied, RECORD, params, {
      ...{ method: "PUT", program: true },
      body: { data: [sent] },
    });
    expect([sent, answer.text]).toEqual([sent, expect.stringContaining("SUCCESS")]);
    expect(await stored(id)).toMatchObject(VALUES);
  });

  it.each([
    ["Seen_At", "1600-01-01T00:00:00+00:00"],
    ["Seen_At", "1600-01-01T01:57:00+01:57"],
    ["Seen_Amount", "101010101"],
    ["Seen_Share", "101010101"],
    ["Seen_Count", 101010101],
  ])("is kept off the record: %s written as %s", async (field, value) => {
    const id = await make("Biçim");
    await mask({ Leads: mine() });
    const params = { module: "Leads", recordId: id };
    await request(denied, RECORD, params, {
      ...{ method: "PUT", program: true },
      body: { data: [{ [field]: value }] },
    });
    expect(await stored(id)).toMatchObject(VALUES);
  });

  it("is kept off the record: an own export", async () => {
    const id = await make("Dosya");
    await mask({ Leads: mine() });
    const service = getTransferService();
    const module = "Leads" as const;
    const job = await service.runExport(denied.ctx, { module, fields: "all" } as never);
    const file = await service.downloadExport(denied.ctx, job.id);
    const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
    const preview = await service.previewImport(denied.ctx, module, {
      name: "x.csv",
      bytes,
    } as never);
    const wanted = new Set(["id", ...Object.keys(VALUES)]);
    const mapping = preview.suggestedMapping.map((row) =>
      row.field && wanted.has(row.field) ? row : { column: row.column, field: null },
    );
    expect(mapping.filter(({ field }) => field)).toHaveLength(wanted.size);
    const result = await service.runImport(denied.ctx, module, preview.uploadId, {
      ...{ mode: "update", matchField: "id", mapping, defaults: [] },
    } as never);
    expect(await stored(id)).toMatchObject(VALUES);
    // Sample records that wait for an approval refuse their rows.
    expect(result.rows?.filter(({ outcome }) => outcome === "warning")).toEqual([]);
  });
});

describe("masks set while masking was off", () => {
  it("are checked against the rules once it is switched on", async () => {
    await mask({}, false);
    const rule = {
      type: "validationRule.save",
      rule: {
        field: "field:Account_Site",
        criteria: { field: "field:Account_Site", comparator: "equal", value: "Kapalı" },
        ...{ message: "No", executesOn: "create_edit", active: true },
      },
    };
    await customize(rule, "Accounts");
    const fields = { Accounts: { Account_Site: full() } };
    await expect(mask(fields)).rejects.toThrow();
    await mask(fields, false);
    await expect(mask(fields)).rejects.toThrow();
  });
});

describe("the entry in the audit log", () => {
  it("names every field, also of a record with a long name", async () => {
    const records = getRecordService(owner.ctx);
    const { id } = await records.create("Accounts", {
      ...{ Account_Name: `Uzun ${"a".repeat(190)}`, Phone: "+902120000001", Fax: "+902120000002" },
      ...{ Website: "https://a.example", Annual_Revenue: 5, Employees: 6 },
      ...{ Billing_City: "X", Billing_Street: "Y", Billing_Code: "1", Shipping_City: "Z" },
      ...{ Shipping_Street: "Q", Shipping_Code: "2", Description: "D" },
    });
    const names = [
      ...["Annual_Revenue", "Employees", "Fax", "Website", "Billing_City", "Billing_Street"],
      ...["Billing_Code", "Shipping_City", "Shipping_Street", "Shipping_Code", "Phone"],
    ];
    await mask({ Accounts: Object.fromEntries(names.map((name) => [name, full()])) });
    const answer = await request(
      trusted,
      "v2.2/[module]/actions/unmask",
      { module: "Accounts" },
      { body: { ids: [id], fields: names } },
    );
    expect(answer.text).toContain("+902120000001");
    const log = JSON.stringify(await listAudit(owner.ctx, { entity: "setting:field_masking" }));
    expect(names.filter((name) => !log.includes(name))).toEqual([]);
  });

  it("is not written, and nothing given, for a record out of reach", async () => {
    await mask({ Accounts: { Phone: full() } });
    const answer = await request(
      trusted,
      "v2.2/[module]/actions/unmask",
      { module: "Accounts" },
      { body: { ids: ["999999999999999999"], fields: ["Phone"] } },
    );
    expect(answer.status).toBe(404);
  });
});
