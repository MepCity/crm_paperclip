// biome-ignore-all lint/suspicious/noTemplateCurlyInString: formula field tokens are source text
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ForbiddenError, SchemaStaleError, ValidationError } from "../errors";
import { type MaskingSettings, NO_MASKING } from "../masking/model";
import { createFixtureRecordService } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureMetadataBaselines,
} from "../records/fixture/metadata-projection";
import {
  linkedRelatedColumnKey,
  linkedRelatedListId,
  lookupRelatedListId,
} from "../records/related-list-ids";
import type { CustomizationCommand } from "./commands";
import { InMemorySchemaCoordinator, schemaRevision } from "./coordinator";
import { InMemoryCustomizationAdapter } from "./memory";
import { snapshotSchema } from "./schema";
import { CustomizationService } from "./service";
import { fieldBase } from "./test-fields";

function setup() {
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "columns",
    orgName: "Columns",
    userId: "actor",
    role: "admin" as const,
  };
  const metadata = new InMemoryCustomizationAdapter(fixtureMetadataBaselines());
  const schema = new InMemorySchemaCoordinator(metadata);
  const catalog = {
    nameField: (module: string) => ({ Contacts: "Full_Name", Vendors: "Vendor_Name" })[module],
  };
  const change = (role: "admin" | "member") =>
    new CustomizationService(
      { ...ctx, role },
      metadata,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      catalog,
    );
  const records = createFixtureRecordService(ctx, { schema });
  const revision = (module: string) => schemaRevision(schema.read(ctx.orgId, module));
  const execute = (
    module: string,
    command: CustomizationCommand,
    role: "admin" | "member" = "admin",
    expectedRevision = revision(module),
  ) => change(role).execute(module, { expectedRevision, command }, [command.type]);
  return { ctx, metadata, records, revision, execute, catalog };
}

/** The same on the record store, which a renamed field needs. */
function stored() {
  const ctx = { ...setup().ctx, orgId: randomUUID() };
  const records = createFixtureRecordService(ctx);
  const service = new CustomizationService(ctx, fixtureCustomizationPort(), true);
  const execute = async (module: string, command: CustomizationCommand) =>
    service.execute(
      module,
      { expectedRevision: (await records.getModuleProjection(module)).revision, command },
      [command.type],
    );
  const idOf = async (module: string, name: string) =>
    (await records.getModuleProjection(module)).fields.find(({ apiName }) => apiName === name)
      ?.id ?? "";
  return { records, execute, idOf };
}

const columns = {
  type: "relatedList.columns",
  listId: "contacts",
  module: "Contacts",
  fields: ["Full_Name", "Email"],
} as const;

it("accepts a legacy snapshot and saves the list on the parent, with revision and organization isolation", async () => {
  const { ctx, metadata, records, revision, execute } = setup();
  const previous = snapshotSchema.parse(metadata.definition(ctx.orgId, "Accounts"));
  expect(previous.relatedListColumns).toBeUndefined();
  const expectedRevision = revision("Accounts");
  const saved = await execute("Accounts", { ...columns, fields: [...columns.fields] });
  expect(saved.revision).toBe(revision("Accounts"));
  expect(saved.revision).not.toBe(expectedRevision);
  await expect(records.getModuleProjection("Accounts")).resolves.toMatchObject({
    relatedListColumns: { contacts: { module: "Contacts", fields: columns.fields } },
  });
  expect((await records.getModuleProjection("Contacts")).relatedListColumns).toBeUndefined();
  expect(metadata.definition(randomUUID(), "Accounts").relatedListColumns).toBeUndefined();
  await expect(
    execute("Accounts", { ...columns, fields: [...columns.fields] }, "admin", expectedRevision),
  ).rejects.toBeInstanceOf(SchemaStaleError);
});

it.each([
  { ...columns, fields: ["Full_Name", "Unknown_Field"] },
  { ...columns, fields: ["Full_Name", "Full_Name"] },
  { ...columns, fields: ["Email"] },
  {
    ...columns,
    fields: ["Full_Name", ...Array.from({ length: 50 }, (_, index) => `Field_${index}`)],
  },
  // Nothing leads from a vendor to an account.
  { ...columns, module: "Vendors", fields: ["Vendor_Name"] },
  { ...columns, fields: [...columns.fields], listId: "custom-Contacts-Email" },
  { ...columns, fields: [...columns.fields], listId: "../contacts" },
  { ...columns, fields: [...columns.fields], module: "Accounts" },
  { ...columns, fields: [...columns.fields], module: "Unknown_Module" },
])("refuses invalid related list column commands", async (command) => {
  const { execute, revision } = setup();
  const before = revision("Accounts");
  await expect(execute("Accounts", command)).rejects.toBeInstanceOf(ValidationError);
  expect(revision("Accounts")).toBe(before);
});

it("requires layout customization permission", async () => {
  const { execute } = setup();
  await expect(
    execute("Accounts", { ...columns, fields: [...columns.fields] }, "member"),
  ).rejects.toBeInstanceOf(ForbiddenError);
});

it("validates a lookup-made list and omits a field retired after saving", async () => {
  const { records, execute } = setup();
  const base = {
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
  };
  await execute("Contacts", {
    type: "field.create",
    field: {
      ...base,
      apiName: "Related_Group",
      label: "Related Group",
      dataType: "lookup",
      lookup: { module: "Accounts" },
    },
  });
  await execute("Contacts", {
    type: "field.create",
    field: { ...base, apiName: "Reference_Code", label: "Reference Code", dataType: "text" },
  });
  const fieldId = (await records.getModuleProjection("Contacts")).fields.find(
    ({ apiName }) => apiName === "Reference_Code",
  )?.id;
  if (!fieldId) throw new Error("Missing added field");
  const listId = lookupRelatedListId("Contacts", "Related_Group");
  const command = { ...columns, listId, fields: ["Full_Name", "Reference_Code", "Email"] };
  await execute("Accounts", command);
  await expect(execute("Leads", command)).rejects.toBeInstanceOf(ValidationError);
  await execute("Contacts", { type: "field.retire", fieldId });
  expect(
    (await records.getModuleProjection("Accounts")).relatedListColumns?.[listId]?.fields,
  ).toEqual(["Full_Name", "Email"]);
  await expect(execute("Accounts", command)).rejects.toBeInstanceOf(ValidationError);
});

it("uses the same list identity and default-view columns for a multi-select lookup", async () => {
  const { ctx, metadata, records, execute } = setup();
  await execute("Contacts", {
    type: "field.create",
    field: {
      ...fieldBase,
      apiName: "Related_Groups",
      label: "Related Groups",
      dataType: "multiselectlookup",
      acceptsJsonArray: true,
      massUpdate: false,
      relatedLabel: "Related Contacts",
      lookup: { module: "Accounts" },
    },
  });
  const listId = linkedRelatedColumnKey("Contacts", "Related_Groups");
  const legacy = linkedRelatedListId("Contacts", "Related_Groups");
  await metadata.applyPatch(ctx.orgId, "Accounts", 0, {
    relatedListColumns: { [legacy]: { module: "Contacts", fields: ["Full_Name", "Phone"] } },
  });
  const projection = await records.getModuleProjection("Accounts");
  const view = (await records.listViews("Contacts")).find(({ isDefault }) => isDefault);
  expect(projection.linkedListDefaultColumns?.[listId]).toEqual(view?.columns);
  expect(projection.relatedListColumns?.[listId]?.fields).toEqual(["Full_Name", "Phone"]);
  await execute("Accounts", {
    ...columns,
    listId: legacy,
    fields: [...columns.fields],
  });
  expect(
    (await records.getModuleProjection("Accounts")).relatedListColumns?.[listId]?.fields,
  ).toEqual(columns.fields);
});

it("projects field permissions without removing hidden selections from the organization", async () => {
  const { ctx, metadata, revision, execute, records, catalog } = setup();
  await execute("Contacts", {
    type: "field.create",
    field: { ...fieldBase, apiName: "Private_Value", label: "Private Value", dataType: "double" },
  });
  await execute("Contacts", {
    type: "field.create",
    field: {
      ...fieldBase,
      apiName: "Computed_Value",
      label: "Computed Value",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "${Private_Value} + 1", blank: "empty" },
    },
  });
  await execute("Accounts", { ...columns, fields: [...columns.fields, "Computed_Value"] });
  const profile = standardPermissions();
  const data: AccessData = {
    orgId: ctx.orgId,
    userId: ctx.userId,
    version: 1,
    groupMembers: [],
    defaults: [],
    rules: [],
    fieldRows: ["Email", "Private_Value"].map((field) => ({
      module: "Contacts",
      field,
      access: "hidden",
    })),
    profile: {
      id: "profile",
      kind: "standard",
      permissions: { ...profile, admin: { ...profile.admin, moduleCustomization: true } },
    },
    roles: [{ id: "role", name: "Role", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: ctx.userId, roleId: "role", profileId: "profile" }],
  };
  const access = async () => buildAccessSnapshot(data);
  const viewer = { ...ctx, role: "member" as const };
  const read = createFixtureRecordService(viewer, { access });
  expect((await read.getModuleProjection("Accounts")).relatedListColumns?.contacts?.fields).toEqual(
    ["Full_Name"],
  );
  const customize = await new CustomizationService(
    viewer,
    metadata,
    true,
    undefined,
    access,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    catalog,
  ).prepare();
  await expect(
    customize.execute(
      "Accounts",
      {
        expectedRevision: revision("Accounts"),
        command: { ...columns, fields: ["Full_Name", "Computed_Value"] },
      },
      ["relatedList.columns"],
    ),
  ).rejects.toBeInstanceOf(ValidationError);
  await customize.execute(
    "Accounts",
    {
      expectedRevision: revision("Accounts"),
      command: { ...columns, fields: ["Full_Name", "Phone"] },
    },
    ["relatedList.columns"],
  );
  expect((await read.getModuleProjection("Accounts")).relatedListColumns?.contacts?.fields).toEqual(
    ["Full_Name", "Phone"],
  );
  expect(
    (await records.getModuleProjection("Accounts")).relatedListColumns?.contacts?.fields,
  ).toEqual(["Full_Name", "Email", "Computed_Value", "Phone"]);
});

it("keeps separate saved columns for case-distinct linked lookups", async () => {
  const { ctx, metadata, records, execute } = setup();
  const first = linkedRelatedColumnKey("Contacts", "Groups");
  const second = linkedRelatedColumnKey("Contacts", "groups");
  for (const apiName of ["Groups", "groups"]) {
    await execute("Contacts", {
      type: "field.create",
      field: {
        ...fieldBase,
        apiName,
        label: apiName,
        dataType: "multiselectlookup",
        acceptsJsonArray: true,
        massUpdate: false,
        relatedLabel: apiName,
        lookup: { module: "Accounts" },
      },
    });
  }
  expect(linkedRelatedListId("Contacts", "Groups")).toBe(linkedRelatedListId("Contacts", "groups"));
  const legacy = linkedRelatedListId("Contacts", "Groups");
  await metadata.applyPatch(ctx.orgId, "Accounts", 0, {
    relatedListColumns: { [legacy]: { module: "Contacts", fields: ["Full_Name", "Mobile"] } },
  });
  expect((await records.getModuleProjection("Accounts")).relatedListColumns).toEqual({});
  await expect(
    execute("Accounts", { ...columns, listId: legacy, fields: [...columns.fields] }),
  ).rejects.toBeInstanceOf(ValidationError);
  await execute("Accounts", { ...columns, listId: first, fields: ["Full_Name", "Email"] });
  await execute("Accounts", { ...columns, listId: second, fields: ["Full_Name", "Phone"] });
  expect((await records.getModuleProjection("Accounts")).relatedListColumns).toEqual({
    [first]: { module: "Contacts", fields: ["Full_Name", "Email"] },
    [second]: { module: "Contacts", fields: ["Full_Name", "Phone"] },
  });
  expect(metadata.auditEntries(ctx.orgId, "Accounts").at(-1)?.targetIds).toEqual([]);
});

const order = {
  type: "relatedList.sort",
  listId: "contacts",
  module: "Contacts",
  sort: { field: "Email", order: "desc" },
} as const;

it("saves the order of a list for everybody beside its columns, and takes it away again", async () => {
  const { ctx, metadata, records, revision, execute } = setup();
  await execute("Accounts", { ...columns, fields: [...columns.fields] });
  const before = snapshotSchema.parse(metadata.definition(ctx.orgId, "Accounts"));
  expect(before.relatedListSorts).toBeUndefined();
  const stale = revision("Accounts");
  await execute("Accounts", order);
  expect(await records.getModuleProjection("Accounts")).toMatchObject({
    relatedListColumns: { contacts: { module: "Contacts", fields: columns.fields } },
    relatedListSorts: { contacts: { module: "Contacts", field: "Email", order: "desc" } },
  });
  expect(metadata.definition(randomUUID(), "Accounts").relatedListSorts).toBeUndefined();
  await expect(execute("Accounts", order, "admin", stale)).rejects.toBeInstanceOf(SchemaStaleError);
  await execute("Accounts", { ...order, sort: null });
  const after = await records.getModuleProjection("Accounts");
  expect(after).not.toHaveProperty("relatedListSorts");
  expect(after.relatedListColumns?.contacts?.fields).toEqual(columns.fields);
  // A version from before there were orders refuses a layout with a name it does not know.
  expect(metadata.customizations(ctx.orgId).get("Accounts")?.snapshot).not.toHaveProperty(
    "relatedListSorts",
  );
  expect(
    metadata
      .auditEntries(ctx.orgId, "Accounts")
      .slice(-2)
      .map(({ operation }) => operation),
  ).toEqual(["relatedList.sort", "relatedList.sort"]);
});

it.each([
  ["an unknown field", { sort: { field: "Unknown_Field", order: "asc" as const } }],
  ["an unknown direction", { sort: { field: "Email", order: "up" as "asc" } }],
  ["a list of another relation", { listId: "custom-Contacts-Email" }],
  ["a malformed list", { listId: "../contacts" }],
  ["a module without a relation", { module: "Vendors" }],
  ["a list of tags, which has no order", { sort: { field: "Tag", order: "asc" as const } }],
])("refuses an order by %s and still takes the right one", async (_what, wrong) => {
  const { execute, records, revision } = setup();
  const before = revision("Accounts");
  await expect(execute("Accounts", { ...order, ...wrong })).rejects.toBeInstanceOf(ValidationError);
  expect(revision("Accounts")).toBe(before);
  await execute("Accounts", order);
  expect((await records.getModuleProjection("Accounts")).relatedListSorts).toEqual({
    contacts: { module: "Contacts", ...order.sort },
  });
});

it("saves the order of every list that a relation makes, without a table of lists", async () => {
  const { ctx, execute, records } = setup();
  const save = (parent: string, listId: string, module: string, field: string) =>
    execute(parent, { ...order, listId, module, sort: { field, order: "asc" } });
  await save("Deals", "contact-roles", "Contact_Roles", "Contact.Email");
  await expect(save("Deals", "contact-roles", "Contact_Roles", "Contact.X")).rejects.toThrow(
    ValidationError,
  );
  await save("Contacts", "products", "Products", "Unit_Price");
  await save("Vendors", "whatever-it-is-called", "Contacts", "Email");
  expect((await records.getModuleProjection("Deals")).relatedListSorts).toHaveProperty(
    "contact-roles.field",
    "Contact.Email",
  );
  const reader = (hidden: string[]) => {
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: ctx.userId, version: 1 },
      ...{ groupMembers: [], defaults: [], rules: [] },
      fieldRows: hidden.map((field) => ({ module: "Contacts", field, access: "hidden" })),
      profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "role", name: "Role", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: ctx.userId, roleId: "role", profileId: "profile" }],
    };
    return createFixtureRecordService(
      { ...ctx, role: "member" as const },
      { access: async () => buildAccessSnapshot(data) },
    );
  };
  expect((await reader([]).getModuleProjection("Deals")).relatedListSorts).toHaveProperty(
    "contact-roles",
  );
  expect((await reader(["Email"]).getModuleProjection("Deals")).relatedListSorts).toEqual({});
  expect((await records.getModuleProjection("Contacts")).relatedListSorts).toHaveProperty(
    "products.field",
    "Unit_Price",
  );
  expect(await records.getModuleProjection("Vendors")).toHaveProperty(
    "relatedListSorts.whatever-it-is-called.module",
    "Contacts",
  );
});

it("saves the order of the history of a pick list", async () => {
  const { records, execute, idOf } = stored();
  const fieldId = await idOf("Accounts", "Rating");
  await execute("Accounts", {
    type: "field.patch",
    fieldId,
    properties: { historyTracking: { enabled: true, label: "Rating History", fields: [] } },
  });
  const [history] = (await records.getModuleProjection("Accounts")).picklistHistoryLists ?? [];
  if (!history) throw new Error("Missing history");
  const { module } = history;
  const sort = { field: "Modified_Time", order: "asc" } as const;
  await execute("Accounts", { ...order, listId: module, module, sort });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts?.[module]).toEqual({
    module,
    ...sort,
  });
});

it("keeps the order of a history when a field in it gets another API name", async () => {
  const { records, execute, idOf } = stored();
  const projection = () => records.getModuleProjection("Accounts");
  const text = { ...fieldBase, label: "Phase", dataType: "text" } as const;
  const picklist = [{ displayValue: "One", storedValue: "One" }];
  await execute("Accounts", {
    type: "field.create",
    field: { ...text, apiName: "Phase", dataType: "picklist", picklist },
  });
  await execute("Accounts", {
    type: "field.create",
    field: { ...text, apiName: "Reason", label: "Reason" },
  });
  await execute("Accounts", {
    type: "field.patch",
    fieldId: await idOf("Accounts", "Phase"),
    properties: {
      historyTracking: {
        enabled: true,
        label: "Phases",
        fields: [await idOf("Accounts", "Reason")],
      },
    },
  });
  const module = (await projection()).picklistHistoryLists?.[0]?.module ?? "";
  for (const [from, to] of [
    ["Phase", "Step"],
    ["Reason", "Why"],
  ] as const) {
    const sort = { field: from, order: "desc" } as const;
    await execute("Accounts", { ...order, listId: module, module, sort });
    await execute("Accounts", {
      type: "field.rename",
      fieldId: await idOf("Accounts", from),
      apiName: to,
    });
    expect((await projection()).relatedListSorts?.[module]).toEqual({ module, ...sort, field: to });
  }
});

it("keeps an order that reaches through a lookup when either field gets another API name", async () => {
  const { records, execute, idOf } = stored();
  const lookup = { dataType: "lookup", lookup: { module: "Vendors" } } as const;
  await execute("Contacts", {
    type: "field.create",
    field: { ...fieldBase, apiName: "Agency", label: "Agency", ...lookup },
  });
  await execute("Vendors", {
    type: "field.create",
    field: { ...fieldBase, apiName: "Rank", label: "Rank", dataType: "integer" },
  });
  await execute("Accounts", { ...order, sort: { field: "Agency.Rank", order: "asc" } });
  const rename = async (module: string, from: string, apiName: string) =>
    execute(module, { type: "field.rename", fieldId: await idOf(module, from), apiName });
  const saved = async () =>
    (await records.getModuleProjection("Accounts")).relatedListSorts?.contacts?.field;
  await rename("Vendors", "Rank", "Place");
  expect(await saved()).toBe("Agency.Place");
  await rename("Contacts", "Agency", "Bureau");
  expect(await saved()).toBe("Bureau.Place");
});

it("drops the order together with the column it goes by", async () => {
  const { ctx, metadata, records, execute } = setup();
  await execute("Accounts", { ...columns, fields: ["Full_Name", "Email", "Phone"] });
  await execute("Accounts", order);
  await execute("Accounts", { ...columns, fields: ["Full_Name", "Email"] });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts?.contacts).toMatchObject(
    order.sort,
  );
  await execute("Accounts", { ...columns, fields: ["Full_Name", "Phone"] });
  expect(metadata.definition(ctx.orgId, "Accounts")).not.toHaveProperty("relatedListSorts");
});

it("requires the layout permission for an order", async () => {
  await expect(setup().execute("Accounts", order, "member")).rejects.toBeInstanceOf(ForbiddenError);
});

it("leaves the order by a deleted field out until the field is restored", async () => {
  const { records, execute } = setup();
  await execute("Contacts", {
    type: "field.create",
    field: { ...fieldBase, apiName: "Rank", label: "Rank", dataType: "integer" },
  });
  const fieldId = (await records.getModuleProjection("Contacts")).fields.find(
    ({ apiName }) => apiName === "Rank",
  )?.id;
  if (!fieldId) throw new Error("Missing added field");
  await execute("Accounts", { ...order, sort: { field: "Rank", order: "asc" } });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts).toEqual({
    contacts: { module: "Contacts", field: "Rank", order: "asc" },
  });
  await execute("Contacts", { type: "field.retire", fieldId });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts).toEqual({});
  await execute("Contacts", { type: "field.restore", fieldId });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts?.contacts?.field).toBe(
    "Rank",
  );
  // Columns saved without the field leave no order behind that comes back with it.
  await execute("Contacts", { type: "field.retire", fieldId });
  await execute("Accounts", { ...columns, fields: [...columns.fields] });
  await execute("Contacts", { type: "field.restore", fieldId });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts ?? {}).toEqual({});
});

it.each([
  ["quotes", "Quotes", "Quote_Number"],
  ["sales-orders", "Sales_Orders", "SO_Number"],
  ["invoices", "Invoices", "Invoice_Number"],
])("saves the order of %s that line items lead to", async (listId, module, field) => {
  const { execute, records } = setup();
  const sort = { field, order: "asc" } as const;
  await execute("Products", { ...order, listId, module, sort });
  expect((await records.getModuleProjection("Products")).relatedListSorts).toEqual({
    [listId]: { module, ...sort },
  });
  await expect(
    execute("Vendors", { ...order, listId: "invoices", module: "Invoices", sort }),
  ).rejects.toBeInstanceOf(ValidationError);
});

it("saves the columns of a list that line items lead to", async () => {
  const { execute, records, catalog } = setup();
  catalog.nameField = () => "Subject";
  const fields = ["Subject", "Quote_Number"];
  await execute("Products", { ...columns, listId: "quotes", module: "Quotes", fields });
  expect((await records.getModuleProjection("Products")).relatedListColumns).toEqual({
    quotes: { module: "Quotes", fields },
  });
});

it.each(["hidden", "masked"] as const)(
  "keeps the order by a field from a reader for whom it is %s",
  async (kind) => {
    const { ctx, records, execute } = setup();
    await execute("Accounts", order);
    const data: AccessData = {
      orgId: ctx.orgId,
      userId: ctx.userId,
      version: 1,
      groupMembers: [],
      defaults: [],
      rules: [],
      fieldRows:
        kind === "hidden" ? [{ module: "Contacts", field: "Email", access: "hidden" }] : [],
      profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "role", name: "Role", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: ctx.userId, roleId: "role", profileId: "profile" }],
    };
    const masks: MaskingSettings = {
      ...NO_MASKING,
      enabled: true,
      fields: {
        Contacts: { Email: { type: "email", style: "full", count: null, profiles: ["trusted"] } },
      },
    };
    const read = createFixtureRecordService(
      { ...ctx, role: "member" as const },
      {
        access: async () =>
          buildAccessSnapshot({ ...data, ...(kind === "masked" ? { masking: masks } : {}) }),
      },
    );
    expect((await read.getModuleProjection("Accounts")).relatedListSorts).toEqual({});
    expect(
      (await records.getModuleProjection("Accounts")).relatedListSorts?.contacts,
    ).toBeDefined();
    const view = (await read.listViews("Contacts")).find(({ isDefault }) => isDefault);
    await expect(
      read.list("Contacts", { viewId: view?.id ?? "", page: 1, perPage: 10, sort: order.sort }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  },
);
