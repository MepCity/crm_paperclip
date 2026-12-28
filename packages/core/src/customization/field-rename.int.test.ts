// biome-ignore-all lint/suspicious/noTemplateCurlyInString: CRM formula references in test definitions
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULT_PAGE } from "../inventory-templates/model";
import { mergeToken } from "../mail/merge";
import { addressPartNames } from "../records/address-fields";
import { createFixtureRecordService } from "../records/fixture";
import { recordFieldChanges } from "../records/fixture/field-changes";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { withOrg } from "../tenancy";
import { createTestOrganization } from "../testing";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase, type NewField, retireTestField } from "./test-fields";

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

it("renames date tokens in stored templates within the same organization", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await createTestOrganization();
  await addTestFields(ctx, "Accounts", [
    { ...fieldBase, apiName: "Appointment", label: "Appointment", dataType: "datetime" },
  ]);
  const direct = mergeToken("Accounts", "Appointment:date");
  const linked = mergeToken("Contacts__Account_Name", "Appointment:date");
  const insert = (org: typeof ctx, module: string, token: string) =>
    withOrg(org, (tx) =>
      tx.execute(sql`INSERT INTO inventory_templates
      (organization_id, module, use, name, definition, visibility, created_by)
      VALUES (${org.orgId}, ${module}, 'merge', 'Example',
        ${JSON.stringify({ kind: "html", page: DEFAULT_PAGE, html: `<p>${token}</p>`, numbers: false })}::jsonb,
        'private', ${org.userId})`),
    );
  await insert(ctx, "Accounts", direct);
  await insert(ctx, "Contacts", linked);
  await insert(other, "Accounts", direct);

  const records = createFixtureRecordService(ctx);
  const { fields, revision } = await records.getModuleProjection("Accounts");
  const fieldId = fields.find(({ apiName }) => apiName === "Appointment")?.id ?? "";
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    "Accounts",
    { expectedRevision: revision, command: { type: "field.rename", fieldId, apiName: "Visit" } },
    ["field.rename"],
  );
  const templates = (org: typeof ctx) =>
    withOrg(
      org,
      async (tx) =>
        (
          await tx.execute(sql`SELECT module, revision, definition ->> 'html' AS html
      FROM inventory_templates WHERE organization_id = ${org.orgId} ORDER BY module`)
        ).rows,
    );
  expect(await templates(ctx)).toEqual([
    { module: "Accounts", revision: 2, html: `<p>${mergeToken("Accounts", "Visit:date")}</p>` },
    {
      module: "Contacts",
      revision: 2,
      html: `<p>${mergeToken("Contacts__Account_Name", "Visit:date")}</p>`,
    },
  ]);
  expect(await templates(other)).toEqual([
    { module: "Accounts", revision: 1, html: `<p>${direct}</p>` },
  ]);
});

it("rolls back refusals and restores the renamed field, values and audit after a restart", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await createTestOrganization();
  const field = {
    ...fieldBase,
    apiName: "Reference_Code",
    label: "Reference code",
    dataType: "text",
  } as const;
  await addTestFields(ctx, "Leads", [field]);
  await addTestFields(other, "Leads", [field]);
  const records = createFixtureRecordService(ctx);
  const foreign = createFixtureRecordService(other);
  const input = { Last_Name: "Example", Company: "Example", Reference_Code: "example-value" };
  const row = await records.create("Leads", input);
  const foreignRow = await foreign.create("Leads", input);
  const { fields, revision } = await records.getModuleProjection("Leads");
  const fieldId = fields.find(({ apiName }) => apiName === field.apiName)?.id ?? "";
  const port = fixtureCustomizationPort();
  const command = { type: "field.rename", fieldId, apiName: "External_Code" } as const;
  const rename = () =>
    new CustomizationService(ctx, port, true).execute(
      "Leads",
      { expectedRevision: revision, command },
      ["field.rename"],
    );

  const policy = (orgId: string) => sql`INSERT INTO access_field_permissions
    (organization_id, profile_id, module, field_api_name, access)
    SELECT organization_id, id, 'Leads', ${field.apiName}, 'hidden' FROM access_profiles
    WHERE organization_id = ${orgId} AND kind = 'standard'`;
  await withOrg(other, (tx) => tx.execute(policy(other.orgId)));
  await withOrg(ctx, (tx) => tx.execute(policy(ctx.orgId)));
  await expect(rename()).rejects.toMatchObject({
    messageKey: "fieldRenamePolicy",
    messageValues: { policy: "permissions" },
  });
  expect((await records.get("Leads", row.id)).fields).toHaveProperty(
    "Reference_Code",
    input.Reference_Code,
  );
  expect((await records.getModuleProjection("Leads")).revision).toBe(revision);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`DELETE FROM access_field_permissions
    WHERE organization_id = ${ctx.orgId} AND module = 'Leads' AND field_api_name = ${field.apiName}`),
  );

  const workflow = await withOrg(
    ctx,
    async (tx) =>
      (
        await tx.execute(sql`INSERT INTO workflow_rules
    (organization_id, module, name, position, trigger, branches, created_by, updated_by)
      VALUES (${ctx.orgId}, 'Leads', 'Update reference', 0, '{"kind":"record","on":"edit","repeat":true}',
        ${JSON.stringify([
          {
            criteria: null,
            actions: [{ kind: "field_update", field: field.apiName, value: "other" }],
            scheduled: [],
          },
        ])}::jsonb, ${ctx.userId}, ${ctx.userId}) RETURNING id`)
      ).rows[0],
  );
  await expect(rename()).rejects.toMatchObject({
    messageKey: "fieldRenameInUse",
    messageValues: { uses: "Update reference" },
  });
  await withOrg(ctx, (tx) =>
    tx.execute(sql`DELETE FROM workflow_rules
    WHERE organization_id = ${ctx.orgId} AND id = ${workflow?.id}`),
  );

  await withOrg(ctx, async (tx) => {
    const parts = [
      {
        columns: [field.apiName],
        criteria: {
          field: field.apiName,
          comparator: "equal",
          value: field.apiName,
        },
      },
    ];
    await tx.execute(sql`INSERT INTO split_views
      (organization_id, module, created_by, name, basis, per_part, parts, access)
      VALUES (${ctx.orgId}, 'Leads', ${ctx.userId}, 'By reference', 'criteria', 10,
        ${JSON.stringify(parts)}::jsonb, 'only_me')`);
    const names = { "Fields.Leads.Reference_Code": ["Reference code", "Başvuru kodu"] };
    await tx.execute(sql`INSERT INTO translation_languages
      (organization_id, language, names, added_by) VALUES
      (${ctx.orgId}, 'tr', ${JSON.stringify(names)}::jsonb, ${ctx.userId})`);
  });

  const saved = await rename();
  expect((await records.get("Leads", row.id)).fields).toHaveProperty(
    "External_Code",
    input.Reference_Code,
  );
  forgetRecordStoresForTests();
  const restarted = createFixtureRecordService(ctx);
  const metadata = await restarted.getModuleProjection("Leads");
  expect(metadata.revision).toBe(saved.revision);
  expect(metadata.fields.find(({ id }) => id === fieldId)?.apiName).toBe("External_Code");
  const read = (await restarted.get("Leads", row.id)).fields;
  expect(read).toHaveProperty("External_Code", input.Reference_Code);
  expect(read).not.toHaveProperty("Reference_Code");
  const bindings = await withOrg(ctx, async (tx) => ({
    split: (
      await tx.execute(sql`SELECT parts, revision FROM split_views
      WHERE organization_id = ${ctx.orgId} AND name = 'By reference'`)
    ).rows[0],
    translations: (
      await tx.execute(sql`SELECT names FROM translation_languages
      WHERE organization_id = ${ctx.orgId} AND language = 'tr'`)
    ).rows[0]?.names,
  }));
  expect(bindings.split).toMatchObject({
    revision: 2,
    parts: [
      {
        columns: ["External_Code"],
        criteria: { field: "External_Code", value: "Reference_Code" },
      },
    ],
  });
  expect(bindings.translations).toEqual({
    "Fields.Leads.External_Code": ["Reference code", "Başvuru kodu"],
  });
  expect(port.auditEntries(ctx.orgId, "Leads").at(-1)?.operation).toBe("field.rename");
  expect(
    (await createFixtureRecordService(other).get("Leads", foreignRow.id)).fields,
  ).toHaveProperty("Reference_Code", input.Reference_Code);
});

it("reopens all renamed address keys, history, view and formula from durable state", async () => {
  const { ctx } = await createTestOrganization();
  const records = createFixtureRecordService(ctx);
  const port = fixtureCustomizationPort();
  const service = new CustomizationService(ctx, port, true);
  const address: NewField = {
    ...fieldBase,
    apiName: "Site",
    label: "Site address",
    dataType: "address",
    massUpdate: false,
    views: { ...fieldBase.views, quickCreate: false },
  };
  await addTestFields(ctx, "Leads", [
    address,
    { ...address, apiName: "Archive" },
    {
      ...fieldBase,
      apiName: "Place",
      label: "Place",
      dataType: "text",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "${Site_City}", blank: "empty" },
    },
  ]);
  const row = await records.create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    Site_City: "Old City",
    Site_Street_Address: "Market Street",
    Archive_City: "Archive City",
  });
  await records.update("Leads", row.id, { Site_City: "New City" });
  const view = await records.createView("Leads", {
    name: "By site city",
    columns: ["Site_City", "Site_Street_Address"],
    criteria: { field: "Site_City", comparator: "equal", value: "New City" },
    sort: { field: "Site_City", order: "asc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const initial = await records.getModuleProjection("Leads");
  const retiredId = initial.fields.find(({ apiName }) => apiName === "Archive")?.id ?? "";
  await retireTestField(ctx, "Leads", "Archive");
  const { revision, fields } = await records.getModuleProjection("Leads");
  const fieldId = fields.find(({ apiName }) => apiName === "Site")?.id ?? "";
  const rename = (apiName: string) =>
    service.execute(
      "Leads",
      { expectedRevision: revision, command: { type: "field.rename", fieldId, apiName } },
      ["field.rename"],
    );
  await expect(rename("archive_city")).rejects.toMatchObject({ messageKey: "fieldNameTaken" });

  // A policy on a part still protects its data, even though the command names the parent.
  await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO access_field_permissions
    (organization_id, profile_id, module, field_api_name, access)
    SELECT organization_id, id, 'Leads', 'Site_City', 'hidden' FROM access_profiles
    WHERE organization_id = ${ctx.orgId} AND kind = 'standard'`),
  );
  await expect(rename("Depot")).rejects.toMatchObject({ messageKey: "fieldRenamePolicy" });
  await withOrg(ctx, (tx) =>
    tx.execute(sql`DELETE FROM access_field_permissions
    WHERE organization_id = ${ctx.orgId} AND module = 'Leads' AND field_api_name = 'Site_City'`),
  );

  // Report bindings are refused, including when only a single part is named.
  const report = await withOrg(
    ctx,
    async (tx) =>
      (
        await tx.execute(sql`INSERT INTO report_definitions
    (organization_id, name, description, module, columns, idempotency_key, created_by, updated_by)
    VALUES (${ctx.orgId}, 'Site report', '', 'Leads', '["Site_Street_Address"]',
      'address-rename', ${ctx.userId}, ${ctx.userId})
    RETURNING id`)
      ).rows[0],
  );
  await expect(rename("Depot")).rejects.toMatchObject({
    messageKey: "fieldRenameInUse",
    messageValues: { uses: "Site report" },
  });
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE report_definitions SET columns = '["Last_Name"]'
    WHERE organization_id = ${ctx.orgId} AND id = ${report?.id}`),
  );

  const saved = await rename("Depot");
  forgetRecordStoresForTests();
  const restarted = createFixtureRecordService(ctx);
  const metadata = await restarted.getModuleProjection("Leads");
  expect(metadata.revision).toBe(saved.revision);
  expect(metadata.fields.find(({ id }) => id === fieldId)?.apiName).toBe("Depot");
  expect(
    metadata.fields
      .filter((field) => field.addressPart?.parent === "Depot")
      .map(({ apiName }) => apiName),
  ).toEqual(addressPartNames("Depot"));
  const stored = (await restarted.get("Leads", row.id)).fields;
  expect(stored).toMatchObject({
    Depot_City: "New City",
    Depot_Street_Address: "Market Street",
    Place: "New City",
  });
  expect(stored).not.toHaveProperty("Site_City");
  expect(stored).not.toHaveProperty("Archive_City");
  expect(await restarted.getView("Leads", view.id)).toMatchObject({
    columns: ["Depot_City", "Depot_Street_Address"],
    criteria: { field: "Depot_City", comparator: "equal", value: "New City" },
    sort: { field: "Depot_City", order: "asc" },
  });
  expect(
    (await restarted.list("Leads", { viewId: view.id, page: 1, perPage: 10 })).records.map(
      ({ id }) => id,
    ),
  ).toEqual([row.id]);
  expect(
    (await recordFieldChanges(ctx, "Leads", "Depot_City")).get(row.id)?.changes,
  ).toContainEqual(expect.objectContaining({ old: "Old City", new: "New City" }));
  expect((await recordFieldChanges(ctx, "Leads", "Site_City")).get(row.id)?.changes).toEqual([]);
  await service.execute(
    "Leads",
    {
      expectedRevision: metadata.revision,
      command: { type: "field.restore", fieldId: retiredId },
    },
    ["field.restore"],
  );
  expect((await restarted.get("Leads", row.id)).fields.Archive_City).toBe("Archive City");
});
