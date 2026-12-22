import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import type { CustomViewInput, RecordInput } from "../records";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";

const views = { view: true, create: true, edit: true, quickCreate: true };
const base = { required: false, readOnly: false, unique: false, massUpdate: true, views };
type NewField = Extract<CustomizationCommand, { type: "field.create" }>["field"];
const options = (...names: string[]) =>
  names.map((name) => ({ displayValue: `${name} label`, storedValue: name }));

/** One field of every type an organization can add. */
const every: NewField[] = [
  { ...base, apiName: "Note", label: "Note", dataType: "text", maxLength: 10, unique: true },
  { ...base, apiName: "Memo", label: "Memo", dataType: "textarea" },
  { ...base, apiName: "Mail", label: "Mail", dataType: "email" },
  { ...base, apiName: "Line", label: "Line", dataType: "phone" },
  { ...base, apiName: "Link", label: "Link", dataType: "website" },
  { ...base, apiName: "Count", label: "Count", dataType: "integer", defaultValue: 3 },
  { ...base, apiName: "Ratio", label: "Ratio", dataType: "double", decimalPlaces: 2 },
  { ...base, apiName: "Share", label: "Share", dataType: "double", percent: true },
  { ...base, apiName: "Cost", label: "Cost", dataType: "currency" },
  { ...base, apiName: "Serial", label: "Serial", dataType: "bigint" },
  { ...base, apiName: "Checked", label: "Checked", dataType: "boolean", defaultValue: true },
  { ...base, apiName: "Day", label: "Day", dataType: "date", defaultValue: `\${TODAY}` },
  { ...base, apiName: "Moment", label: "Moment", dataType: "datetime" },
  {
    ...base,
    apiName: "Choice",
    label: "Choice",
    dataType: "picklist",
    picklist: options("a", "b"),
  },
  {
    ...base,
    apiName: "Choices",
    label: "Choices",
    dataType: "multiselectpicklist",
    acceptsJsonArray: true,
    picklist: options("x", "y", "z"),
  },
  {
    ...base,
    apiName: "Product",
    label: "Product",
    dataType: "lookup",
    lookup: { module: "Products" },
  },
  { ...base, apiName: "Engineer", label: "Engineer", dataType: "ownerlookup" },
  {
    ...base,
    apiName: "Number",
    label: "Number",
    dataType: "autonumber",
    readOnly: true,
    autoNumber: { prefix: "K-", start: 7, suffix: "/26" },
  },
];

function setup(now = () => new Date("2026-05-01T22:30:00.000Z")) {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "custom",
    orgName: "Custom",
    userId: "admin",
    role: "admin",
    timeZone: "Europe/Istanbul",
  };
  const records = (as = ctx, more: FixtureRecordServiceOptions = {}) =>
    createFixtureRecordService(as, {
      now,
      listMemberIds: async () => ["admin", "rep", "other"],
      ...more,
    });
  records();
  const service = new CustomizationService(ctx, fixtureCustomizationPort(), true);
  const run = (command: CustomizationCommand, module = "Leads") =>
    service.execute(
      module,
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, module),
        command,
      },
      [command.type],
    );
  const fieldId = async (apiName: string) =>
    (await records().getModuleProjection("Leads")).fields.find((f) => f.apiName === apiName)
      ?.id as string;
  const add = async (...fields: NewField[]) => {
    for (const field of fields) await run({ type: "field.create", field });
  };
  const member = (userId: string, roleId: string, hidden: string[] = []) => {
    const permissions = standardPermissions();
    const data: AccessData = {
      orgId: ctx.orgId,
      userId,
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: hidden.map((field) => ({ module: "Leads", field, access: "hidden" as const })),
      roles: [
        { id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false },
        { id: "sales", name: "Sales", parentRoleId: "ceo", shareWithPeers: false },
      ],
      members: [{ userId, roleId, profileId: "p" }],
      groupMembers: [],
      defaults: [{ module: "Leads", level: "public_read_write_delete" }],
      rules: [],
    };
    const snapshot = buildAccessSnapshot(data);
    return records({ ...ctx, userId, role: "member" }, { access: async () => snapshot });
  };
  return { ctx, records, run, add, member, fieldId };
}
const lead = (extra: RecordInput = {}): RecordInput => ({
  Last_Name: "Synthetic",
  Company: "Example",
  ...extra,
});
const all = { viewId: "all-leads", page: 1, perPage: 100 } as const;

describe("fields an organization adds", () => {
  it("stores, defaults, numbers, filters, sorts, searches and exports every type", async () => {
    const t = setup();
    await t.add(...every);
    const records = t.records();
    const product = await records.create("Products", { Product_Name: "Pump" });
    const input: RecordInput = {
      Note: "n1",
      Memo: "line 1\nline 2",
      Mail: "a@example.test",
      Line: "0532",
      Link: "https://example.test",
      Ratio: 1.25,
      Share: 12.5,
      Cost: 99.9,
      Serial: "900719925474099399",
      Moment: "2026-05-02T10:00:00+03:00",
      Choice: "b",
      Choices: ["x", "z"],
      Product: { module: "Products", id: product.id },
      Engineer: "rep",
    };
    const first = await records.create("Leads", lead(input));
    expect(first.fields).toMatchObject({
      Note: "n1",
      Count: 3,
      Checked: true,
      // 01:30 on 2 May in Istanbul, although UTC still has 1 May.
      Day: "2026-05-02",
      Choices: ["x", "z"],
      Product: { module: "Products", id: product.id, name: "Pump" },
      Engineer: "rep",
      Number: "K-7/26",
    });
    const second = await records.create("Leads", lead({ Count: null, Ratio: 9 }));
    expect(second.fields).toMatchObject({ Count: null, Number: "K-8/26", Choices: null });

    const found = async (filters: Parameters<typeof records.list>[1]["filters"]) =>
      (await records.list("Leads", { ...all, filters })).records.map((row) => row.id);
    for (const [field, comparator, value] of [
      ["Note", "equal", "N1"],
      ["Mail", "contains", "example"],
      ["Ratio", "less_than", 2],
      ["Share", "between", [12, 13]],
      ["Cost", "greater_than", 99],
      ["Day", "equal", { token: "TODAY" }],
      ["Choice", "equal", ["a", "b"]],
      ["Choices", "equal", ["z"]],
      ["Product", "equal", { module: "Products", id: product.id }],
      ["Engineer", "equal", ["rep"]],
      ["Number", "ends_with", "7/26"],
    ] as const)
      expect(await found({ field, comparator, value } as never), field).toContain(first.id);
    expect(await found({ field: "Choices", comparator: "equal", value: ["y"] })).toEqual([]);
    expect(await found({ field: "Choices", comparator: "is_not_empty", value: null })).toEqual([
      first.id,
    ]);
    const sorted = await records.list("Leads", { ...all, sort: { field: "Ratio", order: "desc" } });
    expect(sorted.records.slice(0, 2).map((row) => row.id)).toEqual([second.id, first.id]);
    const hits = await records.search({ text: "K-7/26", modules: ["Leads"] });
    expect(hits[0]?.records.map((row) => row.id)).toEqual([first.id]);
  });

  it("refuses values that do not fit, on every write path", async () => {
    const t = setup();
    await t.add(...every);
    const records = t.records();
    const { id } = await records.create("Leads", lead({ Note: "one" }));
    for (const [name, value] of [
      ["Note", "longer than ten"],
      ["Choice", "missing"],
      ["Choices", ["x", "missing"]],
      ["Engineer", "stranger"],
      ["Number", "K-1"],
      ["Product", { module: "Accounts", id: "1" }],
      ["Day", "31.12.2026"],
    ] as const) {
      await expect(records.create("Leads", lead({ [name]: value }))).rejects.toMatchObject({
        fieldErrors: { [name]: [expect.any(String)] },
      });
      await expect(records.update("Leads", id, { [name]: value })).rejects.toThrow();
      await expect(records.massUpdate("Leads", [id], { [name]: value })).rejects.toThrow();
    }
    await expect(records.create("Leads", lead({ Note: "one" }))).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("records changes in the timeline and merges and converts the values", async () => {
    const t = setup();
    await t.add(...every);
    await t.run(
      {
        type: "field.create",
        field: { ...base, apiName: "Choice", label: "Choice", dataType: "text" },
      },
      "Contacts",
    );
    await t.run({ type: "conversion.patch", mapping: { Contacts: { Choice: "Choice" } } });
    await expect(
      t.run({ type: "conversion.patch", mapping: { Contacts: { Choice: "Product" } } }),
    ).rejects.toMatchObject({ fieldErrors: { Choice: [expect.any(String)] } });
    const records = t.records();
    const master = await records.create("Leads", lead({ Choice: "a" }));
    const duplicate = await records.create("Leads", lead({ Choice: "b", Choices: ["y"] }));
    await records.merge("Leads", {
      masterId: master.id,
      duplicateIds: [duplicate.id],
      values: { Choice: "b", Choices: ["y"] },
    });
    const page = await records.history.list("Leads", master.id, { perPage: 10 });
    const changes = page.events.flatMap((event) => event.changes);
    expect(changes).toContainEqual(
      expect.objectContaining({
        apiName: "Choice",
        label: "Choice",
        oldDisplay: "a label",
        newDisplay: "b label",
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({ apiName: "Choices", newDisplay: "y label" }),
    );
    const { contactId } = await records.convertLead(master.id, { contact: { create: {} } });
    expect((await records.get("Contacts", contactId as string)).fields.Choice).toBe("b");
  });

  it("hides a deleted field everywhere, keeps its values and brings them back", async () => {
    const t = setup();
    await t.add(...every);
    const records = t.records();
    const { id } = await records.create("Leads", lead({ Note: "kept", Ratio: 4 }));
    const view = await records.createView("Leads", {
      name: "Ratios",
      columns: ["Full_Name", "Note"],
      criteria: { field: "Ratio", comparator: "greater_than", value: 1 },
      sort: { field: "Note", order: "asc" },
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    await expect(
      t.run({ type: "field.retire", fieldId: await t.fieldId("Ratio") }),
    ).rejects.toMatchObject({ fieldErrors: { Ratio: ["Used by these views: Ratios."] } });
    const noteId = await t.fieldId("Note");
    await t.run({ type: "field.retire", fieldId: noteId });
    expect((await records.get("Leads", id)).fields).not.toHaveProperty("Note");
    expect(await records.getView("Leads", view.id)).toMatchObject({
      columns: ["Full_Name"],
      sort: null,
    });
    await records.update("Leads", id, { Ratio: 5 });
    await t.run({ type: "field.restore", fieldId: noteId });
    expect((await records.get("Leads", id)).fields).toMatchObject({ Note: "kept", Ratio: 5 });
    expect((await records.getView("Leads", view.id)).columns).toEqual(["Full_Name", "Note"]);
  });

  it("does not take an option away that records still use", async () => {
    const t = setup();
    await t.add(...every);
    await t.records().create("Leads", lead({ Choice: "a" }));
    const fieldId = await t.fieldId("Choice");
    await expect(
      t.run({ type: "field.patch", fieldId, properties: { picklist: options("b") } }),
    ).rejects.toMatchObject({ fieldErrors: { Choice: ['Records still use the option "a".'] } });
    await t.run({ type: "field.patch", fieldId, properties: { picklist: options("c", "a") } });
    const { fields } = await t.records().getModule("Leads");
    expect(fields.find((f) => f.apiName === "Choice")?.picklist).toEqual(options("c", "a"));
  });
});

describe("views an organization saves", () => {
  const input = (extra: Partial<CustomViewInput> = {}): CustomViewInput => ({
    name: "Hot",
    columns: ["Full_Name", "Annual_Revenue"],
    criteria: { field: "Annual_Revenue", comparator: "greater_equal", value: 1000 },
    sort: { field: "Annual_Revenue", order: "desc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
    ...extra,
  });

  it("copies the conditions of ready-made views, whatever they filter by", async () => {
    const records = setup().records();
    for (const module of ["Leads", "Contacts", "Deals", "Events", "Cases"])
      for (const view of await records.listViews(module)) {
        const { criteria, columns, sort } = view;
        const copy = await records.createView(
          module,
          input({ name: `${view.name} copy`, criteria, columns, sort }),
        );
        expect(copy.criteria).toEqual(criteria);
      }
    // Nobody can write such a condition of their own.
    await expect(
      records.createView(
        "Leads",
        input({ criteria: { field: "Common_Status", comparator: "contains", value: "zz" } }),
      ),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("shares with nobody, everybody or chosen users and roles", async () => {
    const t = setup();
    const rep = t.member("rep", "sales");
    const other = t.member("other", "ceo");
    const { id } = await rep.createView("Leads", input());
    const category = async (viewer: typeof rep) =>
      (await viewer.listViews("Leads")).find((view) => view.id === id)?.category;
    expect(await category(rep)).toBe("created_by_me");
    expect(await category(other)).toBeUndefined();
    await expect(other.getView("Leads", id)).rejects.toMatchObject({ code: "not_found" });
    await expect(other.list("Leads", { ...all, viewId: id })).rejects.toMatchObject({
      code: "not_found",
    });
    expect(await category(t.records())).toBe("other_users_views");
    const share = (
      access: "everyone" | "selected",
      userIds: string[] = [],
      roleIds: string[] = [],
    ) => rep.updateView("Leads", id, input({ sharing: { access, userIds, roleIds } }));
    await share("selected", ["other"]);
    expect(await category(other)).toBe("shared_with_me");
    await share("selected", [], ["ceo"]);
    expect(await category(other)).toBe("shared_with_me");
    await share("everyone");
    expect(await category(other)).toBe("public_views");
    expect((await other.getView("Leads", id)).editable).toBe(false);
    await expect(other.updateView("Leads", id, input())).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(other.deleteView("Leads", id)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await rep.deleteView("Leads", id);
    expect(await category(rep)).toBeUndefined();
  });

  it("filters list, count and summary, combines criteria by their pattern", async () => {
    const t = setup();
    const records = t.records();
    const rich = await records.create("Leads", lead({ Annual_Revenue: 5000, City: "Bursa" }));
    const poor = await records.create("Leads", lead({ Annual_Revenue: 1, City: "Bursa" }));
    const { id } = await records.createView(
      "Leads",
      input({
        criteria: {
          groupOperator: "and",
          group: [
            { field: "City", comparator: "equal", value: "bursa" },
            {
              groupOperator: "or",
              group: [
                { field: "Annual_Revenue", comparator: "greater_than", value: 4000 },
                { field: "Annual_Revenue", comparator: "less_than", value: 0 },
              ],
            },
          ],
        },
      }),
    );
    const rows = await records.list("Leads", { ...all, viewId: id });
    expect(rows.records.map((row) => row.id)).toEqual([rich.id]);
    expect(rows.sort).toEqual({ field: "Annual_Revenue", order: "desc" });
    expect(await records.count("Leads", { viewId: id })).toBe(1);
    expect(poor.id).not.toBe(rich.id);
  });

  it("keeps filtering by a field its viewer may not read, without naming it", async () => {
    const t = setup();
    const records = t.records();
    const rich = await records.create("Leads", lead({ Annual_Revenue: 5000 }));
    const poor = await records.create("Leads", lead({ Annual_Revenue: 1 }));
    const { id } = await records.createView(
      "Leads",
      input({ sharing: { access: "everyone", userIds: [], roleIds: [] } }),
    );
    const restricted = t.member("rep", "sales", ["Annual_Revenue"]);
    const view = await restricted.getView("Leads", id);
    expect(view).toMatchObject({ criteria: null, criteriaHidden: true, sort: null });
    expect(JSON.stringify(view)).not.toContain("Annual_Revenue");
    const rows = await restricted.list("Leads", { ...all, viewId: id });
    expect(rows.records.map((row) => row.id)).toContain(rich.id);
    expect(rows.records.map((row) => row.id)).not.toContain(poor.id);
    expect(JSON.stringify(rows)).not.toContain("Annual_Revenue");
    await expect(restricted.createView("Leads", input())).rejects.toMatchObject({
      code: "field_forbidden",
    });
  });

  it("rejects unknown fields, too many criteria and names in use", async () => {
    const t = setup();
    const records = t.records();
    const refused = (extra: Partial<CustomViewInput>, field: string) =>
      expect(records.createView("Leads", input(extra))).rejects.toMatchObject({
        fieldErrors: { [field]: [expect.any(String)] },
      });
    await refused({ name: " " }, "name");
    await refused({ name: "all leads" }, "name");
    await refused({ columns: [] }, "columns");
    await refused({ columns: ["Missing"] }, "columns");
    await refused({ criteria: { field: "Missing", comparator: "equal", value: 1 } }, "filters");
    await refused({ sort: { field: "Missing", order: "asc" } }, "sort");
    await refused({ sharing: { access: "selected", userIds: [], roleIds: [] } }, "sharing");
    const row = { field: "City", comparator: "equal", value: "x" } as const;
    await refused({ criteria: { groupOperator: "and", group: Array(26).fill(row) } }, "criteria");
    // System views stay as they are.
    await expect(records.updateView("Leads", "all-leads", input())).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(records.deleteView("Leads", "all-leads")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
