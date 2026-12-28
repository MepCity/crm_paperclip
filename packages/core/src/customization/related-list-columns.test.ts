// biome-ignore-all lint/suspicious/noTemplateCurlyInString: formula field tokens are source text
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ForbiddenError, SchemaStaleError, ValidationError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureMetadataBaselines } from "../records/fixture/metadata-projection";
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
    standardModule: (parent: string, id: string) =>
      parent === "Accounts" && id === "contacts" ? "Contacts" : undefined,
    nameField: (module: string) => (module === "Contacts" ? "Full_Name" : undefined),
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
  { ...columns, fields: [...columns.fields], listId: "notes" },
  { ...columns, fields: [...columns.fields], listId: "../contacts" },
  { ...columns, fields: [...columns.fields], module: "Accounts" },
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
