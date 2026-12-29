import { beforeEach, describe, expect, it } from "vitest";
import {
  type AccessData,
  administratorPermissions,
  buildAccessSnapshot,
  standardPermissions,
} from "../access";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { ForbiddenError, ValidationError } from "../errors";
import { maskedAccess } from "../masking/access";
import { coveredRecords } from "../masking/cover";
import { type MaskingSettings, NO_MASKING, type StoredMaskRule } from "../masking/model";
import { createFixtureRecordService } from "./fixture";
import { projectFrom, saveProjectAsTemplate } from "./project-templates";

/** Values that occur nowhere else, so that finding one in an answer means it got out. */
const PHONE = "+905417008919";
const EMAIL = "gizem.sakli@maskeli.example";
const REVENUE = 73_519_846;
const SECRETS = [PHONE, "7008919", "gizem.sakli", String(REVENUE)];

let ORG = "";
let counter = 0;
const ctxFor = (userId: string) => ({
  orgId: ORG,
  orgSlug: "masked",
  orgName: "Masked",
  userId,
  role: "member" as const,
});

const rule = (type: StoredMaskRule["type"], more: Partial<StoredMaskRule> = {}) => ({
  style: "full" as const,
  count: null,
  profiles: ["trusted"],
  type,
  ...more,
});
const masking: MaskingSettings = {
  ...NO_MASKING,
  enabled: true,
  fields: {
    Leads: {
      Phone: rule("phone", { style: "last", count: 7 }),
      Email: rule("email", { style: "email_name" }),
      Annual_Revenue: rule("currency"),
    },
    Accounts: { Annual_Revenue: rule("currency"), Phone: rule("phone") },
    Contacts: { Phone: rule("phone"), Email: rule("email") },
    Products: { Unit_Price: rule("currency") },
    Projects: { Budgeted_Hours: rule("double") },
  },
};

function snapshotFor(
  userId: string,
  {
    profile = "p",
    admin = false,
    fields = {} as Record<string, "hidden" | "read_only">,
    settings = masking,
  } = {},
) {
  const data: AccessData = {
    orgId: ORG,
    userId,
    version: 1,
    profile: {
      id: profile,
      kind: admin ? "administrator" : "standard",
      permissions: admin ? administratorPermissions() : standardPermissions(),
    },
    fieldRows: Object.entries(fields).map(([field, access]) => ({
      module: "Leads",
      field,
      access,
    })),
    roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId, roleId: "r", profileId: profile }],
    groupMembers: [],
    defaults: [
      ...["Leads", "Accounts", "Contacts", "Products", "Price_Books", "Quotes"],
      ...["Projects", "Project_Templates", "Project_Milestones", "Tasks"],
    ].map((module) => ({
      module,
      level: "public_read_write_delete" as const,
    })),
    rules: [],
    masking: settings,
  };
  return buildAccessSnapshot(data);
}
type Options = Parameters<typeof snapshotFor>[1];
const as = (userId: string, options?: Options) => {
  const snapshot = snapshotFor(userId, options);
  return createFixtureRecordService(ctxFor(userId), { access: async () => snapshot });
};
/** What the pages of the application read. */
const pageOf = (userId: string, options?: Options) => {
  const snapshot = snapshotFor(userId, options);
  return coveredRecords(as(userId, options), async () => snapshot);
};
const query = { viewId: "all-leads", page: 1, perPage: 100 } as const;
const open = (json: unknown) => SECRETS.filter((secret) => JSON.stringify(json).includes(secret));

let system: ReturnType<typeof createFixtureRecordService>;
let id: string;
const stored = async (record = id) => (await system.get("Leads", record)).fields;

beforeEach(async () => {
  ORG = `org-masked-${++counter}`;
  system = createFixtureRecordService(ctxFor("owner"), { system: true });
  ({ id } = await system.create("Leads", {
    Last_Name: "Maskelioğlu",
    Company: "Maskeli AŞ",
    Phone: PHONE,
    Email: EMAIL,
    Annual_Revenue: REVENUE,
    Lead_Source: "Advertisement",
  }));
});

describe("reading a masked field", () => {
  type Service = ReturnType<typeof as>;
  const paths: [string, (service: Service) => Promise<unknown>][] = [
    ["the record", (s) => s.get("Leads", id)],
    ["a list", (s) => s.list("Leads", query)],
    ["chosen columns", (s) => s.list("Leads", { ...query, fields: ["Phone", "Email"] })],
    ["every record", (s) => s.readAll("Leads", { fields: ["Phone", "Email", "Annual_Revenue"] })],
    [
      "an opened view",
      async (s) => {
        const rows = [];
        for await (const row of await s.openView("Leads", { viewId: "all-leads" })) rows.push(row);
        return rows;
      },
    ],
    [
      "a scan",
      async (s) => {
        const rows = [];
        for await (const row of await s.scan("Leads")) rows.push(row);
        return rows;
      },
    ],
    ["the search", (s) => s.search({ text: "Maskelioğlu" })],
    ["the duplicates", (s) => s.findDuplicateGroups("Leads", ["Company"])],
    ["the timeline", (s) => s.history.list("Leads", id, { perPage: 100 })],
    ["an answer to a write", (s) => s.update("Leads", id, { City: "İzmir" })],
    [
      "an answer to a copy",
      (s) => s.create("Leads", { Last_Name: "K", Company: "K" }, { cloneFrom: id }),
    ],
  ];

  it.each(paths)("never tells the value: %s", async (_path, read) => {
    await system.create("Leads", {
      Last_Name: "Maskelioğlu 2",
      Company: "Maskeli AŞ",
      Phone: PHONE,
    });
    await system.update("Leads", id, { Phone: `${PHONE}1` });
    await system.update("Leads", id, { Phone: PHONE });
    const answer = await read(as("viewer"));
    expect(JSON.stringify(answer).length).toBeGreaterThan(2);
    expect(open(answer)).toEqual([]);
    // The same path does tell it to somebody who may see it.
    if (!_path.startsWith("an answer to a copy"))
      expect(open(await read(as("trusted", { profile: "trusted" }))).length).toBeGreaterThan(0);
  });

  it("shows the mask that was chosen", async () => {
    const { fields } = await as("viewer").get("Leads", id);
    expect(fields).toMatchObject({
      Phone: "+90541*******",
      Email: "*****@maskeli.example",
      Annual_Revenue: "********",
      Company: "Maskeli AŞ",
    });
  });

  it("holds for administrators too, whose profile is on the list or is not", async () => {
    expect(open(await as("boss", { admin: true }).get("Leads", id))).toEqual([]);
    const seen = await as("boss", { admin: true, profile: "trusted" }).get("Leads", id);
    expect(seen.fields.Phone).toBe(PHONE);
  });

  it("covers the values of a page for those who may lift the mask", async () => {
    const page = pageOf("trusted", { profile: "trusted" });
    expect(open(await page.get("Leads", id))).toEqual([]);
    const sorted = await page.list("Leads", {
      ...query,
      sort: { field: "Annual_Revenue", order: "desc" },
      filters: { field: "Phone", comparator: "equal", value: PHONE },
    });
    expect(sorted.records.map((row) => row.id)).toEqual([id]);
    expect(open(sorted)).toEqual([]);
  });

  it("covers every list of linked records until the mask is lifted", async () => {
    const links = {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
      ...{ apiName: "Partners", label: "Partners", dataType: "multiselectlookup" as const },
      ...{ lookup: { module: "Accounts" }, relatedLabel: "Leads of" },
    };
    await addTestFields({ ...ctxFor("owner"), role: "admin" }, "Leads", [links]);
    const lead = await system.create("Leads", {
      ...{ Last_Name: "L", Company: "L", Phone: PHONE, Annual_Revenue: REVENUE },
    });
    const product = await system.create("Products", { Product_Name: "Gizli", Unit_Price: REVENUE });
    const account = await system.create("Accounts", { Account_Name: "A", Annual_Revenue: REVENUE });
    const list = "Leads.Partners";
    await system.links.add("Leads", lead.id, "Products", [product.id]);
    await system.links.add("Accounts", account.id, list, [lead.id]);
    await system.links.connect("Leads", lead.id, [{ module: "Products", id: product.id }]);
    const name = { Product_Name: rule("text") };
    const settings = {
      ...masking,
      fields: { ...masking.fields, Products: { ...masking.fields.Products, ...name } },
    };
    const linksOf = (options: Options, ways: readonly "api"[] = []) => {
      const snapshot = maskedAccess(snapshotFor("viewer", { ...options, settings }), ways);
      return createFixtureRecordService(ctxFor("viewer"), { access: async () => snapshot }).links;
    };
    const answers = (service: ReturnType<typeof linksOf>) =>
      Promise.all([
        service.list("Leads", lead.id, "Products"),
        service.list("Leads", lead.id, "Products", { sort: { field: "Unit_Price", order: "asc" } }),
        service.list("Accounts", account.id, list),
        service.list("Accounts", account.id, list, { sort: { field: "Phone", order: "asc" } }),
        service.connections("Leads", lead.id),
      ]);
    for (const page of await answers(linksOf({ profile: "trusted" }))) {
      expect(page.total).toBe(1);
      expect(open(page)).toEqual([]);
      expect(JSON.stringify(page)).not.toContain("Gizli");
    }
    // A program has no screen to lift a mask on.
    for (const page of await answers(linksOf({ profile: "trusted" }, ["api"])))
      expect(JSON.stringify(page)).toMatch(/Gizli|7008919/);
  });

  it("tells a screen that the field is masked and gives it no kind to calculate with", async () => {
    const field = async (service: Service) =>
      (await service.getModule("Leads")).fields.find((row) => row.apiName === "Annual_Revenue");
    expect(await field(as("viewer"))).toMatchObject({
      dataType: "text",
      massUpdate: false,
      masked: { type: "currency", open: false },
    });
    expect(await field(as("trusted", { profile: "trusted" }))).toMatchObject({
      dataType: "currency",
      masked: { type: "currency", open: true },
    });
  });

  it("keeps a hidden field hidden and a read-only one read-only", async () => {
    const service = as("viewer", { fields: { Phone: "hidden", Email: "read_only" } });
    const { fields } = await service.get("Leads", id);
    expect(fields).not.toHaveProperty("Phone");
    expect(fields.Email).toBe("*****@maskeli.example");
    await expect(service.update("Leads", id, { Email: "x@example.com" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("finding out a masked value", () => {
  const equal = { field: "Phone", comparator: "equal", value: PHONE } as const;
  type Service = ReturnType<typeof as>;
  it.each<[string, (service: Service) => Promise<unknown>]>([
    ["a filter", (s) => s.list("Leads", { ...query, filters: equal })],
    ["a sort", (s) => s.list("Leads", { ...query, sort: { field: "Phone", order: "asc" } })],
    ["a count", (s) => s.count("Leads", { viewId: "all-leads", filters: equal })],
    [
      "a sum",
      (s) =>
        s.summarize("Leads", {
          viewId: "all-leads",
          groupBy: "Lead_Source",
          sum: "Annual_Revenue",
        }),
    ],
    ["a filtered search", (s) => s.search({ text: "Mask", modules: ["Leads"], filters: equal })],
    ["a search for duplicates", (s) => s.findDuplicateGroups("Leads", ["Phone"])],
    ["a mass update", (s) => s.massUpdate("Leads", [id], { Phone: "1" })],
  ])("is refused: %s", async (_way, ask) => {
    await expect(ask(as("viewer"))).rejects.toMatchObject({ messageKey: expect.anything() });
    await expect(ask(as("viewer"))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("finds nothing by typing it into a search", async () => {
    for (const text of [PHONE, "gizem.sakli", EMAIL]) {
      expect((await as("viewer").search({ text })).flatMap((group) => group.records)).toEqual([]);
      expect((await as("viewer").list("Leads", { ...query, search: text })).records).toEqual([]);
      const found = await as("trusted", { profile: "trusted" }).search({ text });
      expect(found.flatMap((group) => group.records).map((row) => row.id)).toContain(id);
    }
  });

  it("names a masked difference between duplicates as a conflict", async () => {
    const other = { Last_Name: "Maskelioğlu", Company: "Maskeli AŞ", Annual_Revenue: 1 };
    await system.create("Leads", other);
    const [group] = await as("viewer").findDuplicateGroups("Leads", ["Company"]);
    expect(group?.conflictFields).toContain("Annual_Revenue");
  });
});

describe("the price of a product behind a mask", () => {
  const lineOf = async (service: ReturnType<typeof as>, more: Record<string, unknown>) => {
    const product = await system.create("Products", {
      Product_Name: `Gizli fiyat ${++counter}`,
      Unit_Price: REVENUE,
    });
    const line = { Product_Name: { module: "Products", id: product.id }, Quantity: 1 };
    const input = { Subject: "T", Quoted_Items: [{ ...line, List_Price: 5, ...more }] };
    return JSON.stringify(await service.previewLines?.("Quotes", { input: input as never }));
  };

  it("does not come with a line that claims the price of a rule", async () => {
    const claim = { Price_Rule: { id: "x", name: "x", field: "List_Price" } };
    expect(open(await lineOf(as("viewer"), claim))).toEqual([]);
    expect(open(await lineOf(as("trusted", { profile: "trusted" }), claim))).not.toEqual([]);
  });

  it("does not come with a price book", async () => {
    const book = await system.create("Price_Books", {
      ...{ Price_Book_Name: "Liste", Active: true, Pricing_Model: "Flat" },
      Pricing_Details: [{ From_Range: 1, To_Range: 9, Discount: 0 }] as never,
    });
    const line = { Price_Book_Name: { module: "Price_Books", id: book.id } };
    await expect(lineOf(as("viewer"), line)).rejects.toBeInstanceOf(ValidationError);
    expect(open(await lineOf(as("trusted", { profile: "trusted" }), line))).not.toEqual([]);
  });
});

describe("saving a record with a masked field", () => {
  it("leaves masked hours out of a template, for programs too", async () => {
    const project = await system.create("Projects", {
      ...{ Project_Name: "P", Start_Date: "2027-01-05", Budgeted_Hours: 77 },
    });
    const outside = maskedAccess(snapshotFor("viewer"), ["api"]);
    const program = createFixtureRecordService(ctxFor("viewer"), { access: async () => outside });
    for (const service of [pageOf("viewer"), pageOf("trusted", { profile: "trusted" }), program]) {
      const made = await saveProjectAsTemplate(service, project.id, { name: `Plan ${++counter}` });
      const { fields } = await system.get("Project_Templates", made.id);
      expect(fields.Budgeted_Hours ?? null).toBeNull();
    }
  });

  it("starts a project without the mask of the amount", () => {
    const deal = { id: "1", fields: { Deal_Name: "D", Amount: "********" } };
    expect(projectFrom("Deals", deal).Budget).toBeNull();
    expect(projectFrom("Deals", { id: "1", fields: { Amount: 5 } }).Budget).toBe(5);
  });

  it("keeps the value when the mask comes back, for everybody", async () => {
    for (const service of [as("viewer"), as("trusted", { profile: "trusted" })]) {
      const { fields } = await pageOf("viewer").get("Leads", id);
      const { Phone, Email, Annual_Revenue } = fields;
      await service.update("Leads", id, { City: "Ankara", Phone, Email, Annual_Revenue } as never);
      expect(await stored()).toMatchObject({
        City: "Ankara",
        Phone: PHONE,
        Email: EMAIL,
        Annual_Revenue: REVENUE,
      });
    }
  });

  it("takes a new value and an empty one", async () => {
    await as("viewer").update("Leads", id, { Phone: "+902120000000", Annual_Revenue: 5 });
    expect(await stored()).toMatchObject({ Phone: "+902120000000", Annual_Revenue: 5 });
    await as("viewer").update("Leads", id, { Phone: null });
    expect((await stored()).Phone ?? null).toBeNull();
  });

  it("refuses a mask where there is no value behind it", async () => {
    await expect(
      as("viewer").create("Leads", { Last_Name: "N", Company: "N", Phone: "+90***" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      as("trusted", { profile: "trusted" }).massUpdate("Leads", [id], { Phone: "********" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("merges real values and never a mask", async () => {
    const other = await system.create("Leads", {
      ...{ Last_Name: "Maskelioğlu", Company: "Maskeli AŞ", Phone: "+905550001122" },
    });
    const viewer = as("viewer");
    const request = { masterId: id, duplicateIds: [other.id] };
    await expect(
      viewer.merge("Leads", { ...request, values: { Phone: "********" } }),
    ).resolves.toBeDefined();
    expect(await stored()).toMatchObject({ Phone: PHONE, Annual_Revenue: REVENUE });
  });

  it("does not store the mask of a value that somebody else has cleared meanwhile", async () => {
    const { Phone } = (await pageOf("viewer").get("Leads", id)).fields;
    await system.update("Leads", id, { Phone: null });
    await as("viewer")
      .update("Leads", id, { Phone, City: "Van" } as never)
      .catch(() => {});
    expect((await stored()).Phone ?? null).toBeNull();
  });

  it("copies the real value into a clone", async () => {
    const { fields } = await as("viewer").get("Leads", id);
    const clone = await as("viewer").create(
      "Leads",
      { Last_Name: "Clone", Company: "Clone", Phone: fields.Phone, Email: fields.Email } as never,
      { cloneFrom: id },
    );
    expect(await stored(clone.id)).toMatchObject({ Phone: PHONE, Email: EMAIL });
    expect(open(clone)).toEqual([]);
  });

  it("takes the values of the lead over when it is converted", async () => {
    const { fields } = await as("viewer").get("Leads", id);
    const result = await as("viewer").convertLead(id, {
      account: { create: { Account_Name: "Maskeli AŞ", Phone: fields.Phone } as never },
      contact: { create: { Last_Name: "M", Phone: fields.Phone, Email: fields.Email } as never },
    });
    expect((await system.get("Accounts", result.accountId ?? "")).fields.Phone).toBe(PHONE);
    const contact = await system.get("Contacts", result.contactId ?? "");
    expect(contact.fields).toMatchObject({ Phone: PHONE, Email: EMAIL });
    expect(open(await as("viewer").get("Contacts", result.contactId ?? ""))).toEqual([]);
  });
});

describe("ways out of the application", () => {
  const out = async (exits: Partial<MaskingSettings["exits"]>, options?: Options) => {
    const settings = { ...masking, exits: { ...masking.exits, ...exits } };
    const snapshot = maskedAccess(snapshotFor("viewer", { ...options, settings }), ["api"]);
    const service = createFixtureRecordService(ctxFor("viewer"), { access: async () => snapshot });
    return (await service.get("Leads", id)).fields;
  };
  const trusted = { profile: "trusted" };

  it.each([
    ["permission", undefined, "*"],
    ["permission", trusted, PHONE],
    ["masked", trusted, "*"],
    ["unmasked", undefined, PHONE],
    ["restrict", trusted, undefined],
  ] as const)("%s", async (api, options, phone) => {
    const fields = await out({ api }, options);
    expect(fields.Phone).toBe(phone);
    if (phone === "*") expect(fields.Annual_Revenue).toBe(101010101);
  });
});

describe("concurrent edits with field projection", () => {
  it("compares the covered value and returns only the current mask", async () => {
    const service = as("editor");
    const { fields } = await service.get("Leads", id);
    await system.update("Leads", id, { Phone: "+31212345678" });
    await expect(
      service.update(
        "Leads",
        id,
        { Phone: "+44123456789" },
        {
          seen: { Phone: fields.Phone ?? null },
        },
      ),
    ).rejects.toMatchObject({
      code: "record_changed",
      current: { Phone: "+3121*******" },
    });
    expect((await stored()).Phone).toBe("+31212345678");
    const { fields: current } = await service.get("Leads", id);
    await expect(
      service.update(
        "Leads",
        id,
        { Phone: "+44123456789" },
        {
          seen: { Phone: current.Phone ?? null },
        },
      ),
    ).resolves.toBeDefined();
  });

  it("leaves hidden field values and audit fields out of the conflict", async () => {
    const snapshot = snapshotFor("editor", { fields: { Email: "hidden" } });
    const editor = createFixtureRecordService(ctxFor("editor"), {
      access: async () => ({
        ...snapshot,
        withheld: new Map([["Leads", new Set(["Modified_By"])]]),
      }),
    });
    const { fields } = await editor.get("Leads", id);
    await system.update("Leads", id, { Company: "New company", Email: "hidden@example.test" });
    const error = await editor
      .update(
        "Leads",
        id,
        { Company: "Draft company" },
        {
          seen: { Company: fields.Company ?? null },
        },
      )
      .catch((error: unknown) => error);
    expect(error).toMatchObject({ code: "record_changed", current: { Company: "New company" } });
    expect(error).not.toHaveProperty("current.Email");
    expect(error).toHaveProperty("modifiedBy", undefined);
    expect(JSON.stringify(error)).not.toContain("hidden@example.test");
  });
});
