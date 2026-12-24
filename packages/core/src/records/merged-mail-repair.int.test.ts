import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { OrgContext } from "../tenancy/types";
import { createFixtureRecordService } from "./fixture";
import { forgetRecordStoresForTests } from "./fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "./persistence";

const MIGRATION = new URL("../../../db/migrations/0344_merges_and_imports.sql", import.meta.url);
let admin: pg.Client;
let db: Database;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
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
  await admin?.end();
});

it("gives e-mails left on merged records to the record that stayed at last", async () => {
  const ctx: OrgContext = {
    ...{ orgId: randomUUID(), orgSlug: "mail", orgName: "Mail", userId: "someone" },
    role: "admin",
  };
  const service = createFixtureRecordService(ctx, { system: true });
  const add = async (module: string, name: string) =>
    (
      await service.create(
        module,
        module === "Leads" ? { Last_Name: name, Company: "Port" } : { Last_Name: name },
      )
    ).id;
  const [last, middle, first] = [
    await add("Leads", "Last"),
    await add("Leads", "Middle"),
    await add("Leads", "First"),
  ];
  const [person, twin, back, deleted] = [
    await add("Contacts", "Person"),
    await add("Contacts", "Twin"),
    await add("Contacts", "Back"),
    await add("Contacts", "Deleted"),
  ];
  await service.merge("Leads", { masterId: middle, values: {}, duplicateIds: [first] });
  await service.merge("Leads", { masterId: last, values: {}, duplicateIds: [middle] });
  await service.merge("Contacts", { masterId: person, values: {}, duplicateIds: [twin, back] });
  await service.delete("Contacts", [deleted]);
  const bin = await service.recycleBin.list({ module: "Contacts" });
  const entry = bin.entries.find(({ recordId }) => recordId === back);
  await service.recycleBin.restore([String(entry?.id)]);

  const link = (message: string, module: string, record: string, source = "auto") =>
    admin.query(
      `INSERT INTO mail_links (organization_id, message_id, module, record_id, source, ambiguous)
       VALUES ($1, $2, $3, $4, $5, false)`,
      [ctx.orgId, message, module, record, source],
    );
  // The messages themselves are not needed here.
  await admin.query("SET session_replication_role = replica");
  await link("a", "leads", first);
  await link("b", "leads", middle, "manual");
  await link("b", "leads", last);
  await link("c", "contacts", twin);
  await link("d", "contacts", back);
  await link("e", "contacts", deleted);
  await link("f", "contacts", person);

  const sql = readFileSync(MIGRATION, "utf8");
  const links = async () =>
    (
      await admin.query(
        `SELECT message_id, record_id FROM mail_links WHERE organization_id = $1 ORDER BY 1, 2`,
        [ctx.orgId],
      )
    ).rows.map((row) => [row.message_id, row.record_id]);
  for (let run = 0; run < 2; run++) {
    await admin.query(sql);
    expect(await links()).toEqual([
      ["a", last],
      ["b", last],
      ["c", person],
      ["d", back],
      ["e", deleted],
      ["f", person],
    ]);
  }
});
