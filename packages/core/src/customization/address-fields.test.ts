import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { addressPartNames, MAX_FIELD_API_NAME } from "../records/address-fields";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import { importable } from "../transfer/import";
import { suggestMapping } from "../transfer/mapping";
import type { CustomizationCommand } from "./commands";
import { withFieldPlaced } from "./layout-placement";
import { CustomizationService } from "./service";
import { fieldBase, type NewField } from "./test-fields";

const apiName = "Site_Address";
const city = "Site_Address_City";
const partNames = addressPartNames(apiName);
const definition: NewField = {
  ...fieldBase,
  apiName,
  label: "Site address",
  dataType: "address",
  massUpdate: false,
  views: { ...fieldBase.views, quickCreate: false },
};

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgName: "Address",
    orgSlug: "address",
    userId: "rep",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx);
  const port = fixtureCustomizationPort();
  const service = new CustomizationService(ctx, port, true);
  const module = "Leads";
  const schema = () => port.readEffective(ctx.orgId, module);
  const execute = async (
    command: { type: CustomizationCommand["type"] } & Record<string, unknown>,
  ) =>
    service.execute(
      module,
      { expectedRevision: (await records.getModuleProjection(module)).revision, command },
      [command.type],
    );
  const create = (field = definition) => execute({ type: "field.create", field, placed: true });
  return { ctx, records, schema, execute, create, module };
}

it("creates, moves, renames, retires and restores one address without losing its values", async () => {
  const { ctx, records, schema, execute, create, module } = setup();
  const initial = await schema();
  await create();
  const made = await schema();
  const parent = made.fields.find((field) => field.apiName === apiName);
  const parts = made.fields.filter((field) => field.addressPart?.parent === apiName);
  expect(parent).toMatchObject({ dataType: "address", readOnly: true });
  expect(made.revision).toBe(initial.revision + 1);
  expect(parts.map((field) => field.apiName)).toEqual(partNames);
  expect(parts.map((field) => field.dataType)).toEqual([
    "picklist",
    "text",
    "text",
    "text",
    "picklist",
    "text",
    "double",
    "double",
  ]);
  for (const [child, builtIn] of [
    ["Site_Address_Country_Region", "Country"],
    ["Site_Address_State_Province", "State"],
  ]) {
    const original = initial.fields.find(({ apiName }) => apiName === builtIn);
    const part = parts.find(({ apiName }) => apiName === child);
    expect(part?.globalSet).toBe(original?.globalSet);
    expect(part?.picklist).toEqual(original?.picklist);
  }
  const address = { [city]: "Ankara", Site_Address_Street_Address: "Market Street" };
  const created = await records.create(module, {
    Last_Name: "Depot",
    Company: "Warehouse",
    Owner: ctx.userId,
    ...address,
  });
  expect((await records.get(module, created.id)).fields).toMatchObject(address);
  const query = {
    viewId: "all-leads",
    page: 1,
    perPage: 10,
    filters: { field: city, comparator: "equal" as const, value: "Ankara" },
  };
  expect((await records.list(module, query)).records.map(({ id }) => id)).toEqual([created.id]);
  const headers = ["Site address - City", "Site_Address_Street_Address"];
  const columns = (await records.getModule(module)).fields
    .filter(importable)
    .map(({ apiName, label, dataType }) => ({ apiName, label, type: dataType }));
  expect(suggestMapping(headers, columns)).toEqual([
    { column: 0, field: city },
    { column: 1, field: "Site_Address_Street_Address" },
  ]);
  const layout = made.layouts[0];
  if (!layout) throw new Error("Expected a default layout.");
  const fieldId = parent?.id ?? "";
  const partId = parts[0]?.id ?? "";
  const sectionId = layout.sections.at(-1)?.id ?? "";
  await expect(
    execute({ type: "field.patch", fieldId: partId, properties: { label: "Other" } }),
  ).rejects.toMatchObject({ code: "validation" });
  await expect(execute({ type: "field.retire", fieldId: partId })).rejects.toMatchObject({
    code: "validation",
  });
  await expect(
    execute({
      type: "layout.patch",
      layout: withFieldPlaced(layout, partId, sectionId),
    }),
  ).rejects.toMatchObject({ code: "validation" });
  await execute({
    type: "field.patch",
    fieldId,
    properties: { label: "Warehouse address" },
    layout: withFieldPlaced(layout, fieldId, sectionId),
  });
  const moved = await schema();
  expect(moved.revision).toBe(made.revision + 1);
  expect(moved.layouts[0]?.sections.at(-1)?.fields).toContain(fieldId);
  expect(
    moved.layouts[0]?.sections
      .flatMap((section) => section.fields)
      .filter((id) => parts.some((part) => part.id === id)),
  ).toEqual([]);
  expect(moved.fields.find((field) => field.apiName === city)?.label).toBe(
    "Warehouse address - City",
  );
  await execute({ type: "field.retire", fieldId });
  expect((await schema()).revision).toBe(moved.revision + 1);
  expect(
    (await schema()).fields.filter((field) => field.apiName === apiName || field.addressPart),
  ).toEqual([]);
  expect((await records.get(module, created.id)).fields).not.toHaveProperty(city);
  await execute({ type: "field.restore", fieldId });
  const restored = await schema();
  expect(restored.revision).toBe(moved.revision + 2);
  expect(restored.fields.filter((field) => field.addressPart).map(({ id }) => id)).toEqual(
    parts.map(({ id }) => id),
  );
  expect((await records.get(module, created.id)).fields).toMatchObject(address);
});

it("reserves every member name, including after retirement, and shortens long names", async () => {
  const { schema, create, execute } = setup();
  const name = "A".repeat(MAX_FIELD_API_NAME + 1);
  await create({ ...definition, apiName: name });
  const own = (await schema()).fields.filter((field) => field.apiName.startsWith("AAA"));
  expect(own).toHaveLength(9);
  expect(own.every((field) => field.apiName.length <= MAX_FIELD_API_NAME)).toBe(true);
  const text = {
    ...fieldBase,
    apiName: city.toLowerCase(),
    dataType: "text" as const,
    label: "City",
  };
  const { revision } = await schema();
  await create(text);
  await expect(create()).rejects.toMatchObject({ messageKey: "fieldNameTaken" });
  expect((await schema()).revision).toBe(revision + 1);
  const other = "Other_Site";
  await create({ ...definition, apiName: other });
  const parent = (await schema()).fields.find((field) => field.apiName === other);
  await execute({ type: "field.retire", fieldId: parent?.id ?? "" });
  await expect(create({ ...text, apiName: `${other}_City` })).rejects.toMatchObject({
    messageKey: "fieldNameTaken",
  });
});

it("requires the street and applies parent and individual field permissions", async () => {
  const { create, ctx, records, module } = setup();
  await create({ ...definition, required: true });
  const lead = { Last_Name: "Depot", Company: "Warehouse", Owner: ctx.userId, [city]: "Ankara" };
  await expect(records.create(module, lead)).rejects.toMatchObject({ reason: "mandatory" });
  const { id } = await records.create(module, { ...lead, Site_Address_Street_Address: "Street" });
  const limited = (field: string, access: "hidden" | "read_only") =>
    createFixtureRecordService(ctx, {
      access: async () =>
        buildAccessSnapshot({
          orgId: ctx.orgId,
          userId: ctx.userId,
          version: 1,
          profile: { id: "p", kind: "standard", permissions: standardPermissions() },
          fieldRows: [{ module, field, access }],
          roles: [{ id: "r", name: "Sales", parentRoleId: null, shareWithPeers: false }],
          members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
          groupMembers: [],
          defaults: [{ module, level: "public_read_write_delete" }],
          rules: [],
        }),
    });
  expect((await limited(apiName, "hidden").get(module, id)).fields).not.toHaveProperty(city);
  expect((await limited(city, "hidden").get(module, id)).fields).not.toHaveProperty(city);
  await expect(
    limited(apiName, "read_only").update(module, id, { [city]: "Izmir" }),
  ).rejects.toMatchObject({ code: "field_forbidden" });
});

it("saves an address, a pick list and an address lifecycle change in one revision", async () => {
  const { ctx, schema, execute, create, module, records } = setup();
  await create();
  await create({ ...definition, apiName: "Archive", label: "Archive" });
  const initial = await schema();
  const parent = initial.fields.find(({ apiName }) => apiName === definition.apiName);
  const archive = initial.fields.find(({ apiName }) => apiName === "Archive");
  if (!parent || !archive) throw new Error("Missing address");
  await execute({ type: "field.retire", fieldId: archive.id });

  const before = await schema();
  const layout = before.layouts[0];
  if (!layout) throw new Error("Missing layout");
  const long = "A".repeat(MAX_FIELD_API_NAME + 1);
  const nextLayout = withFieldPlaced(withFieldPlaced(layout, "draft:address"), "draft:condition");
  const options = Array.from({ length: 70 }, (_, index) => ({
    storedValue: `Value ${index}`,
    displayValue: `Option ${index}`,
  }));
  const { savedLayout } = await execute({
    type: "layout.save",
    layout: nextLayout,
    create: [
      {
        tempId: "draft:address",
        field: {
          ...definition,
          apiName: long,
          label: "Delivery",
          tooltip: "Loading entrance",
          required: true,
        },
      },
      {
        tempId: "draft:condition",
        field: {
          ...fieldBase,
          apiName: "Condition",
          label: "Condition",
          dataType: "picklist",
          picklist: options,
        },
      },
    ],
    patch: [{ fieldId: "field:City", properties: { label: "Main city" } }],
    retire: [parent.id],
    restore: [archive.id],
  });
  const after = await schema();
  const address = after.fields.find(({ id }) => id === savedLayout?.created["draft:address"]);
  if (!address) throw new Error("Missing newly saved address");
  expect(address).toMatchObject({
    dataType: "address",
    required: true,
    readOnly: true,
    tooltip: "Loading entrance",
  });
  const parts = after.fields.filter((field) => field.addressPart?.parent === address.apiName);
  expect(parts.map(({ apiName }) => apiName)).toEqual(addressPartNames(address.apiName));
  expect(parts.every(({ apiName }) => apiName.length <= MAX_FIELD_API_NAME)).toBe(true);
  expect(after.fields.find(({ apiName }) => apiName === "Condition")?.picklist).toEqual(options);
  const placed = after.layouts.flatMap((layout) =>
    layout.sections.flatMap(({ columns }) => columns.flat()),
  );
  expect(placed).toEqual(
    expect.arrayContaining([address.id, archive.id, savedLayout?.created["draft:condition"]]),
  );
  expect(placed).not.toContain(parent.id);
  for (const { id } of parts) expect(placed).not.toContain(id);
  expect(after.fields.filter(({ addressPart }) => addressPart?.parent === "Archive")).toHaveLength(
    8,
  );
  expect(
    after.fields.filter(({ addressPart }) => addressPart?.parent === parent.apiName),
  ).toHaveLength(0);
  expect(after.revision).toBe(before.revision + 1);
  expect(
    fixtureCustomizationPort()
      .auditEntries(ctx.orgId, module)
      .filter(({ revision }) => revision === after.revision)
      .map(({ operation }) => operation),
  ).toEqual([
    "layout.save",
    "field.create",
    "field.create",
    "field.patch",
    "field.retire",
    "field.restore",
  ]);
  const street = parts.find((field) => field.addressPart?.suffix === "Street_Address")?.apiName;
  if (!street) throw new Error("Missing street field");
  const row = await records.create(module, {
    Last_Name: "Example",
    Company: "Example",
    [street]: "Main Road",
    Condition: "Value 0",
  });
  expect((await records.get(module, row.id)).fields).toMatchObject({
    [street]: "Main Road",
    Condition: "Value 0",
  });
});

it("rejects a batch name colliding with a derived name in either order or after retirement", async () => {
  const { schema, execute, create } = setup();
  const createAddress = { tempId: "draft:address", field: definition };
  const createCity = {
    tempId: "draft:city",
    field: { ...fieldBase, apiName: city.toLowerCase(), label: "Locality", dataType: "text" },
  };
  const before = await schema();
  const layout = before.layouts[0];
  for (const create of [
    [createCity, createAddress],
    [createAddress, createCity],
  ]) {
    await expect(
      execute({ type: "layout.save", layout, create, patch: [], retire: [] }),
    ).rejects.toMatchObject({ fieldErrors: { [create[1]?.tempId ?? ""]: [expect.any(String)] } });
    expect(await schema()).toEqual(before);
  }
  await create();
  const address = (await schema()).fields.find(({ apiName }) => apiName === definition.apiName);
  if (!address) throw new Error("Missing address");
  await execute({ type: "field.retire", fieldId: address.id });
  const retired = await schema();
  await expect(
    execute({
      type: "layout.save",
      layout: retired.layouts[0],
      create: [createCity],
      patch: [],
      retire: [],
    }),
  ).rejects.toMatchObject({ fieldErrors: { "draft:city": [expect.any(String)] } });
  expect(await schema()).toEqual(retired);
});

it("refuses to place, patch or retire a derived address field directly", async () => {
  const { schema, execute, create } = setup();
  await create();
  const before = await schema();
  const part = before.fields.find(({ apiName }) => apiName === city);
  const layout = before.layouts[0];
  if (!layout || !part) throw new Error("Missing address part");
  const batch = { type: "layout.save", layout, create: [], patch: [], retire: [] } as const;
  for (const input of [
    { ...batch, layout: withFieldPlaced(layout, part.id) },
    { ...batch, patch: [{ fieldId: part.id, properties: { label: "Unusable" } }] },
    { ...batch, retire: [part.id] },
  ]) {
    await expect(execute(input)).rejects.toMatchObject({ code: "validation" });
    expect(await schema()).toEqual(before);
  }
});
