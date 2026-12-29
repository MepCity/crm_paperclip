// biome-ignore-all lint/suspicious/noTemplateCurlyInString: formula field tokens are source text
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  DEFAULT_PAGE,
  linkSource,
  type TemplateDefinition,
  templateDefinitionSchema,
} from "../inventory-templates/model";
import { mergeToken } from "../mail/merge";
import {
  ADDRESS_PART_ORDER,
  addressPartName,
  addressPartNames,
  MAX_ADDRESS_API_NAME,
  MAX_FIELD_API_NAME,
} from "../records/address-fields";
import type { Criteria, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { recordFieldChanges } from "../records/fixture/field-changes";
import {
  fixtureCustomizationPort,
  fixtureMetadataBaselines,
} from "../records/fixture/metadata-projection";
import { loadedStore } from "../records/fixture/open-store";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { InMemorySchemaCoordinator } from "./coordinator";
import { renamedTemplate } from "./field-rename";
import { InMemoryCustomizationAdapter } from "./memory";
import { CustomizationService } from "./service";
import {
  addTestFields,
  everyField,
  fieldBase,
  type NewField,
  retireTestField,
} from "./test-fields";

const measure = { ...fieldBase, apiName: "Measure", label: "Measure", dataType: "double" } as const;

it("renames date presentations in field blocks, HTML and tables without changing labels", () => {
  const owner = "Contacts";
  const source = "Contacts__Account_Name";
  const links = new Map([[source, "Accounts"]]);
  const oldPath = `${source}.Appointment:date`;
  const token = mergeToken(source, "Appointment:date");
  const rename = {
    module: "Accounts",
    fieldIds: new Set<string>(),
    names: new Map([["Appointment", "Visit"]]),
  };
  const look = { align: "left", background: "", space: "none" } as const;
  const definition: TemplateDefinition = {
    kind: "design",
    page: DEFAULT_PAGE,
    headerOn: "all",
    footerOn: "all",
    header: [{ ...look, id: "text", type: "text", html: `<p>${token}</p>` }],
    body: [
      {
        ...look,
        id: "field",
        type: "field",
        field: oldPath,
        text: token,
        label: "before",
        keepEmpty: true,
      },
    ],
    footer: [
      { ...look, id: "table", type: "table", header: false, borders: false, rows: [[token]] },
    ],
  };
  const renamed = renamedTemplate(definition, owner, rename, links);
  expect(renamed).toMatchObject({
    header: [{ html: `<p>${mergeToken(source, "Visit:date")}</p>` }],
    body: [{ field: `${source}.Visit:date`, text: token }],
    footer: [{ rows: [[mergeToken(source, "Visit:date")]] }],
  });
  expect(renamedTemplate(renamed, owner, rename, links)).toBe(renamed);
  const plain: TemplateDefinition = {
    kind: "text",
    page: DEFAULT_PAGE,
    numbers: false,
    text: `${token}|${mergeToken(owner, "Appointment:date")}`,
  };
  expect(
    renamedTemplate(
      plain,
      owner,
      {
        ...rename,
        module: owner,
        names: new Map([["Account_Name", "Company"]]),
      },
      links,
    ),
  ).toMatchObject({
    text: `${mergeToken("Contacts__Company", "Appointment:date")}|${mergeToken(owner, "Appointment:date")}`,
  });
});

it("keeps template definitions valid after renaming a field or lookup to the API name limit", () => {
  const owner = "Contacts";
  const oldName = "Account_Name";
  const nextName = "A".repeat(MAX_FIELD_API_NAME);
  const look = { align: "left", background: "", space: "none" } as const;
  const definition: TemplateDefinition = {
    kind: "design",
    page: DEFAULT_PAGE,
    headerOn: "all",
    footerOn: "all",
    header: [],
    body: [
      {
        ...look,
        id: "own",
        type: "field",
        field: `${owner}.${oldName}`,
        label: "none",
        text: "",
        keepEmpty: true,
      },
      {
        ...look,
        id: "link",
        type: "field",
        field: `${linkSource(owner, oldName)}.Created_Time:date`,
        label: "none",
        text: "",
        keepEmpty: true,
      },
    ],
    footer: [],
  };
  const renamed = renamedTemplate(
    definition,
    owner,
    {
      module: owner,
      fieldIds: new Set(),
      names: new Map([[oldName, nextName]]),
    },
    new Map([[linkSource(owner, oldName), "Accounts"]]),
  );
  expect(templateDefinitionSchema.parse(renamed)).toMatchObject({
    body: [
      { field: `${owner}.${nextName}` },
      { field: `${linkSource(owner, nextName)}.Created_Time:date` },
    ],
  });
  const tooLong = renamedTemplate(
    definition,
    owner,
    {
      module: owner,
      fieldIds: new Set(),
      names: new Map([[oldName, `${nextName}B`]]),
    },
    new Map(),
  );
  expect(templateDefinitionSchema.safeParse(tooLong).success).toBe(false);
});

function setup(schema?: InMemorySchemaCoordinator) {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgName: "Example",
    orgSlug: "example",
    userId: "owner",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx, schema ? { schema } : undefined);
  const port = schema?.metadata ?? fixtureCustomizationPort();
  const run = async (module: string, command: CustomizationCommand, actor = ctx) => {
    const { revision: expectedRevision } = await records.getModuleProjection(module);
    return new CustomizationService(actor, port, true).execute(
      module,
      { expectedRevision, command },
      [command.type],
    );
  };
  const fieldId = async (module: string, apiName: string) => {
    const { fields } = await records.getModuleProjection(module);
    const field = fields.find((other) => other.apiName === apiName);
    if (!field) throw new Error("Missing test field");
    return field.id;
  };
  return { ctx, records, port, run, fieldId };
}

it("renames a field in records, the recycle bin, history, views, formulas, layouts and rules", async () => {
  const { ctx, records, port, run, fieldId } = setup();
  await addTestFields(ctx, "Deals", [
    measure,
    {
      ...fieldBase,
      apiName: "Doubled",
      label: "Doubled",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "${ Deals.Measure } + ${Measure}", blank: "empty" },
    },
    {
      ...fieldBase,
      apiName: "Literal",
      label: "Literal",
      dataType: "text",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "'${Measure}'", blank: "empty" },
    },
  ]);
  await addTestFields(ctx, "Accounts", [
    {
      ...fieldBase,
      apiName: "Total",
      label: "Total",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      rollup: {
        module: "Deals",
        field: "Account_Name",
        function: "sum",
        aggregate: "Measure",
        criteria: { field: "Measure", comparator: "greater_than", value: 0 },
      },
    },
  ]);
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const deal: RecordInput = {
    Deal_Name: "Example",
    Stage: "Qualification",
    Closing_Date: "2026-12-30",
    Account_Name: { module: "Accounts", id: account.id },
    Measure: 8,
  };
  const first = await records.create("Deals", deal);
  await records.update("Deals", first.id, { Measure: 9 });
  const second = await records.create("Deals", { ...deal, Measure: 12 });
  await records.delete("Deals", [second.id]);
  const criteria: Criteria = { field: "Measure", comparator: "greater_than", value: 5 };
  const view = await records.createView("Deals", {
    name: "Measured",
    criteria,
    columns: ["Deal_Name", "Measure"],
    sort: { field: "Measure", order: "desc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const id = await fieldId("Deals", "Measure");
  await run("Deals", {
    type: "validationRule.save",
    rule: {
      field: id,
      criteria: { field: id, comparator: "less_than", value: 0 },
      active: true,
      executesOn: "create_edit",
      message: "Enter a positive number.",
    },
  });
  const accountsBefore = (await records.getModuleProjection("Accounts")).revision;

  await run("Deals", { type: "field.rename", fieldId: id, apiName: "Measured_Value" });
  const projection = await records.getModuleProjection("Deals");
  expect(projection.fields.find((field) => field.id === id)?.apiName).toBe("Measured_Value");
  expect(projection.layout.flatMap(({ fields }) => fields)).toContain("Measured_Value");
  expect(projection.layout.flatMap(({ fields }) => fields)).not.toContain("Measure");
  expect(projection.validationRules?.[0]).toMatchObject({
    field: "Measured_Value",
    criteria: { field: "Measured_Value" },
  });
  expect(await records.getView("Deals", view.id)).toMatchObject({
    columns: ["Deal_Name", "Measured_Value"],
    criteria: { ...criteria, field: "Measured_Value" },
    sort: { field: "Measured_Value", order: "desc" },
  });
  const list = await records.list("Deals", { viewId: view.id, page: 1, perPage: 10 });
  expect(list.records.map(({ id }) => id)).toEqual([first.id]);
  const { fields } = await records.get("Deals", first.id);
  expect(fields).toMatchObject({ Measured_Value: 9, Doubled: 18, Literal: "${Measure}" });
  expect(fields).not.toHaveProperty("Measure");
  expect((await records.get("Accounts", account.id)).fields.Total).toBe(9);
  expect((await records.getModuleProjection("Accounts")).revision).not.toBe(accountsBefore);
  await expect(records.update("Deals", first.id, { Measured_Value: -1 })).rejects.toMatchObject({
    fieldErrors: { Measured_Value: ["Enter a positive number."] },
  });
  const history = await recordFieldChanges(ctx, "Deals", "Measured_Value");
  expect(history.get(first.id)?.changes).toContainEqual(
    expect.objectContaining({ old: 8, new: 9 }),
  );
  const [deleted] = (await records.recycleBin.list({ module: "Deals" })).entries;
  await records.recycleBin.restore([deleted?.id ?? ""]);
  expect((await records.get("Deals", second.id)).fields.Measured_Value).toBe(12);
  expect((await records.get("Accounts", account.id)).fields.Total).toBe(21);
  expect(port.auditEntries(ctx.orgId, "Deals").at(-1)).toMatchObject({
    operation: "field.rename",
    actorId: ctx.userId,
    targetIds: [id],
  });
});

it("keeps auto numbers in sequence and refuses protected, retired, invalid and unauthorized names", async () => {
  const { ctx, records, run, fieldId } = setup();
  const number = everyField.find(({ apiName }) => apiName === "Number");
  if (!number) throw new Error("Missing auto number fixture");
  await addTestFields(ctx, "Leads", [number, measure]);
  await retireTestField(ctx, "Leads", "Measure");
  const id = await fieldId("Leads", "Number");
  const command = (apiName: string) => ({ type: "field.rename", fieldId: id, apiName }) as const;
  for (const [name, key] of [
    ["Measure", "fieldNameTaken"],
    ["Last_Name", "fieldNameTaken"],
    ["id", "fieldNameReserved"],
    ["constructor", "fieldNameReserved"],
    ["9-test", "fieldNameFormat"],
    ["A".repeat(121), "fieldNameLength"],
  ]) {
    await expect(run("Leads", command(name ?? ""))).rejects.toMatchObject({ messageKey: key });
  }
  await expect(
    run("Leads", { ...command("Last"), fieldId: "field:Last_Name" }),
  ).rejects.toMatchObject({
    messageKey: "fieldProtected",
  });
  await expect(
    run("Leads", command("Serial_Number"), { ...ctx, role: "member" }),
  ).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    run("Leads", command("Serial_Number"), { ...ctx, sandboxOf: "production" }),
  ).rejects.toMatchObject({ messageKey: "sandboxOnly" });
  const input = { Last_Name: "Example", Company: "Example" };
  const first = await records.create("Leads", input);
  await run("Leads", command("Serial_Number"));
  const second = await records.create("Leads", input);
  expect((await records.get("Leads", first.id)).fields.Serial_Number).toBe(first.fields.Number);
  expect(second.fields.Serial_Number).toBe("K-8/26");
});

const site: NewField = {
  ...fieldBase,
  apiName: "Site",
  label: "Site address",
  dataType: "address",
  massUpdate: false,
  views: { ...fieldBase.views, quickCreate: false },
};

it("moves all address parts and their references together, including in the recycle bin", async () => {
  const { ctx, records, run, fieldId, port } = setup();
  await addTestFields(ctx, "Leads", [
    site,
    {
      ...fieldBase,
      apiName: "Position_Sum",
      label: "Position sum",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      formula: {
        expression: "${Leads.Site_Coordinates_Latitude} + ${Site_Coordinates_Longitude}",
        blank: "empty",
      },
    },
  ]);
  const parts = {
    Country_Region: "United States",
    Flat_House_No_Building_Apartment_Name: "Unit 5",
    Street_Address: "Market Street",
    City: "Old City",
    State_Province: "Florida (United States)",
    Zip_Postal_Code: "12345",
    Coordinates_Latitude: 12.25,
    Coordinates_Longitude: 20.5,
  };
  const values = (parent: string, city: string) =>
    Object.fromEntries(
      ADDRESS_PART_ORDER.map((part) => [
        addressPartName(parent, part),
        part === "City" ? city : parts[part],
      ]),
    );
  const input: RecordInput = {
    Last_Name: "Example",
    Company: "Example",
    ...values("Site", "Old City"),
  };
  const row = await records.create("Leads", input);
  const removed = await records.create("Leads", input);
  await records.delete("Leads", [removed.id]);
  await records.update("Leads", row.id, { Site_City: "New City" });
  const view = await records.createView("Leads", {
    name: "Site cities",
    columns: ["Site_City", "Site_Street_Address"],
    criteria: { field: "Site_City", comparator: "equal", value: "New City" },
    sort: { field: "Site_City", order: "asc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const id = await fieldId("Leads", "Site");
  const before = await records.getModuleProjection("Leads");
  const newName = "A".repeat(MAX_ADDRESS_API_NAME);
  const city = addressPartName(newName, "City");
  await run("Leads", { type: "field.rename", fieldId: id, apiName: newName });
  const after = await records.getModuleProjection("Leads");
  const oldIds = before.fields
    .filter((field) => field.addressPart?.parent === "Site")
    .map(({ id }) => id);
  const renamed = after.fields.filter((field) => field.addressPart?.parent === newName);
  expect(renamed.map(({ id }) => id)).toEqual(oldIds);
  expect(renamed.map(({ apiName }) => apiName)).toEqual(addressPartNames(newName));
  expect(after.layout.flatMap(({ fields }) => fields)).toContain(newName);
  const { fields } = await records.get("Leads", row.id);
  expect(fields).toMatchObject({ ...values(newName, "New City"), Position_Sum: 32.75 });
  for (const part of addressPartNames("Site")) expect(fields).not.toHaveProperty(part);
  expect(await records.getView("Leads", view.id)).toMatchObject({
    columns: [city, addressPartName(newName, "Street_Address")],
    criteria: { field: city, comparator: "equal", value: "New City" },
    sort: { field: city, order: "asc" },
  });
  expect(
    (await records.list("Leads", { viewId: view.id, page: 1, perPage: 10 })).records.map(
      ({ id }) => id,
    ),
  ).toEqual([row.id]);
  expect((await recordFieldChanges(ctx, "Leads", city)).get(row.id)?.changes).toContainEqual(
    expect.objectContaining({ old: "Old City", new: "New City" }),
  );
  expect((await recordFieldChanges(ctx, "Leads", "Site_City")).get(row.id)?.changes).toEqual([]);
  const [deleted] = (await records.recycleBin.list({ module: "Leads" })).entries;
  await records.recycleBin.restore([deleted?.id ?? ""]);
  expect((await records.get("Leads", removed.id)).fields).toMatchObject(
    values(newName, "Old City"),
  );
  expect(port.auditEntries(ctx.orgId, "Leads").at(-1)).toMatchObject({
    operation: "field.rename",
    targetIds: [id],
  });
});

it("refuses direct part renames, long and reserved names, and address collisions with any field", async () => {
  const { ctx, records, run, fieldId } = setup();
  const text = { ...fieldBase, label: "Code", dataType: "text" } as const;
  await addTestFields(ctx, "Leads", [
    site,
    { ...site, apiName: "Used" },
    { ...site, apiName: "Archive" },
    { ...text, apiName: "Active_City" },
    { ...text, apiName: "Retired_City" },
    { ...text, apiName: "Code" },
  ]);
  await retireTestField(ctx, "Leads", "Archive");
  await retireTestField(ctx, "Leads", "Retired_City");
  const id = await fieldId("Leads", "Site");
  const part = await fieldId("Leads", "Site_City");
  const scalar = await fieldId("Leads", "Code");
  const { revision } = await records.getModuleProjection("Leads");
  for (const [target, apiName, messageKey] of [
    [part, "Other_City", "fieldProtected"],
    [id, "X".repeat(MAX_ADDRESS_API_NAME + 1), "fieldNameLength"],
    [id, "id", "fieldNameReserved"],
    [id, "Invalid name", "fieldNameFormat"],
    [id, "cItY", "fieldNameTaken"],
    [id, "AcTiVe", "fieldNameTaken"],
    [id, "retired", "fieldNameTaken"],
    [id, "USED_city", "fieldNameTaken"],
    [id, "archive_CITY", "fieldNameTaken"],
    [scalar, "archive_city", "fieldNameTaken"],
  ] as const) {
    await expect(
      run("Leads", { type: "field.rename", fieldId: target, apiName }),
    ).rejects.toMatchObject({ messageKey });
  }
  expect((await records.getModuleProjection("Leads")).revision).toBe(revision);
});

it.each([
  ["active parent", "Depot", false],
  ["active part", "Depot_City", false],
  ["deleted part", "Depot_City", true],
] as const)(
  "refuses stored values at a destination for the %s",
  async (_, destination, deleted) => {
    const { ctx, records, run, fieldId } = setup();
    await addTestFields(ctx, "Leads", [site]);
    const row = await records.create("Leads", {
      Last_Name: "Example",
      Company: "Example",
      Site_City: "Old City",
    });
    if (deleted) await records.delete("Leads", [row.id]);
    // Simulate a legacy value whose field definition is gone.
    const store = loadedStore(ctx.orgId)?.modules.get("Leads");
    const rows = deleted ? store?.deletedRecords : store?.records;
    const stored = rows?.get(row.id);
    if (!rows || !stored) throw new Error("Missing stored test record");
    rows.set(row.id, { ...stored, fields: { ...stored.fields, [destination]: "Legacy" } });

    const before = await records.getModuleProjection("Leads");
    await expect(
      run("Leads", {
        type: "field.rename",
        fieldId: await fieldId("Leads", "Site"),
        apiName: "Depot",
      }),
    ).rejects.toMatchObject({ messageKey: "fieldRenameStoredValues" });
    expect((await records.getModuleProjection("Leads")).revision).toBe(before.revision);
    expect(rows.get(row.id)?.fields).toMatchObject({
      [destination]: "Legacy",
      Site_City: "Old City",
    });
  },
);

it("refuses an address when even one derived destination is reserved", async () => {
  const baseline = fixtureMetadataBaselines().find(({ apiName }) => apiName === "Leads");
  if (!baseline) throw new Error("Missing Leads baseline");
  const port = new InMemoryCustomizationAdapter([
    {
      ...baseline,
      reservedApiNames: [...baseline.reservedApiNames, "depot_city"],
    },
  ]);
  const { run, fieldId } = setup(new InMemorySchemaCoordinator(port));
  await run("Leads", { type: "field.create", field: site, placed: true });
  await expect(
    run("Leads", {
      type: "field.rename",
      fieldId: await fieldId("Leads", "Site"),
      apiName: "Depot",
    }),
  ).rejects.toMatchObject({ messageKey: "fieldNameReserved" });
});

it("rejects a layout draft opened before an address API name changed", async () => {
  const { ctx, records, port, run, fieldId } = setup();
  const module = "Leads";
  await addTestFields(ctx, module, [
    {
      ...fieldBase,
      apiName: "Delivery",
      label: "Delivery",
      dataType: "address",
      massUpdate: false,
      views: { ...fieldBase.views, quickCreate: false },
    },
  ]);
  const id = await fieldId(module, "Delivery");
  const { revision: expectedRevision } = await records.getModuleProjection(module);
  const layout = port.readEffectiveSync(ctx.orgId, module).layouts[0];
  await run(module, { type: "field.rename", fieldId: id, apiName: "Dropoff" });
  const after = port.readEffectiveSync(ctx.orgId, module);
  const { revision } = await records.getModuleProjection(module);
  const audit = port.auditEntries(ctx.orgId, module);
  const command = {
    type: "layout.save",
    layout,
    create: [],
    retire: [],
    patch: [{ fieldId: id, properties: { label: "A changed address" } }],
  };
  const service = new CustomizationService(ctx, port, true);
  await expect(
    service.execute(module, { expectedRevision, command }, ["layout.save"]),
  ).rejects.toMatchObject({ code: "schema_stale", revision });
  expect(port.readEffectiveSync(ctx.orgId, module)).toEqual(after);
  expect(port.auditEntries(ctx.orgId, module)).toEqual(audit);
  await service.execute(module, { expectedRevision: revision, command }, ["layout.save"]);
  const saved = port.readEffectiveSync(ctx.orgId, module);
  expect(saved.fields.find((field) => field.id === id)).toMatchObject({
    apiName: "Dropoff",
    label: "A changed address",
  });
  expect(saved.fields.filter(({ addressPart }) => addressPart?.parent === "Dropoff")).toHaveLength(
    8,
  );
  expect(
    port
      .auditEntries(ctx.orgId, module)
      .slice(audit.length)
      .map(({ operation }) => operation),
  ).toEqual(["layout.save", "field.patch"]);
});

it.each(["linked-field-Contacts-Groups", "linked-contacts-groups"])(
  "rewrites saved related list fields and moves renamed lookup keys (%s)",
  async (linkedId) => {
    const { ctx, records, port, run, fieldId } = setup();
    await addTestFields(ctx, "Contacts", [
      measure,
      {
        ...fieldBase,
        apiName: "Related_Lead",
        label: "Related lead",
        dataType: "lookup",
        lookup: { module: "Leads" },
      },
      {
        ...fieldBase,
        apiName: "Groups",
        label: "Groups",
        dataType: "multiselectlookup",
        massUpdate: false,
        acceptsJsonArray: true,
        relatedLabel: "Groups",
        lookup: { module: "Accounts" },
      },
    ]);
    const columns = { module: "Contacts", fields: ["Full_Name", "Measure"] };
    for (const [parent, listId] of [
      ["Leads", "custom-Contacts-Related_Lead"],
      ["Accounts", linkedId],
    ] as const) {
      await port.applyPatch(ctx.orgId, parent, 0, {
        relatedListColumns: { [listId]: columns },
        relatedListSorts: { [listId]: { module: "Contacts", field: "Measure", order: "desc" } },
      });
    }
    const before = (await records.getModuleProjection("Accounts")).revision;
    await run("Contacts", {
      type: "field.rename",
      fieldId: await fieldId("Contacts", "Measure"),
      apiName: "Measured_Value",
    });
    expect((await records.getModuleProjection("Accounts")).revision).not.toBe(before);
    await run("Contacts", {
      type: "field.rename",
      fieldId: await fieldId("Contacts", "Related_Lead"),
      apiName: "Other_Lead",
    });
    await run("Contacts", {
      type: "field.rename",
      fieldId: await fieldId("Contacts", "Groups"),
      apiName: "Teams",
    });
    const renamed = { module: "Contacts", fields: ["Full_Name", "Measured_Value"] };
    expect((await records.getModuleProjection("Leads")).relatedListColumns).toEqual({
      "custom-Contacts-Other_Lead": renamed,
    });
    expect((await records.getModuleProjection("Accounts")).relatedListColumns).toEqual({
      "linked-field-Contacts-Teams": renamed,
    });
    const sorted = { module: "Contacts", field: "Measured_Value", order: "desc" };
    expect((await records.getModuleProjection("Leads")).relatedListSorts).toEqual({
      "custom-Contacts-Other_Lead": sorted,
    });
    expect((await records.getModuleProjection("Accounts")).relatedListSorts).toEqual({
      "linked-field-Contacts-Teams": sorted,
    });
  },
);
