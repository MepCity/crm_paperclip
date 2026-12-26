import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { withOrg } from "../tenancy";
import { createTestOrganization } from "../testing";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase } from "./test-fields";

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
