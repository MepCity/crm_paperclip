// biome-ignore-all lint/suspicious/noTemplateCurlyInString: formula field tokens are source text
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ForbiddenError, SchemaStaleError, ValidationError } from "../errors";
import { type MaskingSettings, NO_MASKING } from "../masking/model";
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
  expect(after.relatedListSorts).toEqual({});
  expect(after.relatedListColumns?.contacts?.fields).toEqual(columns.fields);
  expect(
    metadata
      .auditEntries(ctx.orgId, "Accounts")
      .slice(-2)
      .map(({ operation }) => operation),
  ).toEqual(["relatedList.sort", "relatedList.sort"]);
});

it.each([
  { ...order, sort: { field: "Unknown_Field", order: "asc" as const } },
  { ...order, sort: { field: "Email", order: "up" as "asc" } },
  { ...order, listId: "notes" },
  { ...order, listId: "../contacts" },
  { ...order, module: "Accounts" },
  // A list of tags has no order.
  { ...order, sort: { field: "Tag", order: "asc" as const } },
])("refuses invalid related list orders", async (command) => {
  const { execute, revision } = setup();
  const before = revision("Accounts");
  await expect(execute("Accounts", command)).rejects.toBeInstanceOf(ValidationError);
  expect(revision("Accounts")).toBe(before);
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
  // The page can still be changed afterwards, and the field restored with its order.
  await execute("Accounts", { ...columns, fields: [...columns.fields] });
  await execute("Contacts", { type: "field.restore", fieldId });
  expect((await records.getModuleProjection("Accounts")).relatedListSorts?.contacts?.field).toBe(
    "Rank",
  );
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
