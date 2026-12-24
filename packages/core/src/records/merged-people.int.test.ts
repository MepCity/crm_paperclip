import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { complianceSettings, recordConsent, saveComplianceSettings, setBasis } from "../compliance";
import { NO_COMPLIANCE, NOT_RESTRICTED } from "../compliance/model";
import { heldRecords } from "../compliance/standing";
import { optedOutAddresses } from "../mail/opt-out";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { createTestOrganization } from "../testing";
import type { RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";
import { forgetRecordStoresForTests } from "./fixture/open-store";
import { mergedReferencesObserver, mergeObserver } from "./merged-references";
import { createRecordPersistence, installRecordPersistence } from "./persistence";
import type { RecordWriteObserver } from "./write-observer";

// What a person said about mail and about their data holds for the record that stays, and what a
// merge hands over arrives at the record that stayed at last.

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

const records = (ctx: OrgContext, observer: RecordWriteObserver = merges(ctx)) =>
  createFixtureRecordService(ctx, { system: true, writeObserver: observer });
const merges = (ctx: OrgContext, ...more: RecordWriteObserver[]) =>
  mergeObserver(ctx, mergedReferencesObserver(ctx), ...more);
const person = async (ctx: OrgContext, Last_Name: string, more: RecordInput = {}) =>
  (await records(ctx).create("Contacts", { Last_Name, ...more })).id;
const merge = (ctx: OrgContext, masterId: string, ...duplicateIds: string[]) =>
  records(ctx).merge("Contacts", { masterId, duplicateIds, values: {} });

it("sends no mail to an address that was out, though no record has it any more", async () => {
  const { ctx } = await createTestOrganization();
  const master = await person(ctx, "Ada", { Email: "ada@example.test" });
  const old = await person(ctx, "Ada", { Email: "old@example.test", Email_Opt_Out: true });
  await merge(ctx, master, old);
  const both = ["ada@example.test", "old@example.test"];
  expect((await optedOutAddresses(ctx, both)).sort()).toEqual(both);
});

it("keeps the stricter answer about personal data", async () => {
  const { ctx } = await createTestOrganization();
  const { revision: _, ...off } = NO_COMPLIANCE;
  const consent = {
    ...{ ...off.consent, without: "restrict" as const },
    restricted: { ...NOT_RESTRICTED, email: true },
  };
  await saveComplianceSettings(ctx, { ...off, enabled: true, modules: ["Contacts"], consent }, 0);
  const says = async (id: string, status: "obtained" | "refused") => {
    await setBasis(ctx, "Contacts", [id], "consent");
    await recordConsent(ctx, "Contacts", id, {
      ...{ status, method: "call", givenOn: "2026-01-05", note: "", channels: [] },
    });
  };
  const held = async (id: string) =>
    (
      await heldRecords(ctx, await complianceSettings(ctx), "email", {
        module: "Contacts",
        ids: [id],
      })
    )
      .get("Contacts")
      ?.has(id) ?? false;

  // Refused with another address, against another basis, and against a consent.
  for (const [index, basis] of ["contract", "consent", undefined].entries()) {
    const master = await person(ctx, "Master", { Email: `master${index}@example.test` });
    if (basis === "contract") await setBasis(ctx, "Contacts", [master], "contract");
    if (basis === "consent") await says(master, "obtained");
    const other = await person(ctx, "Other", { Email: `other${index}@example.test` });
    await says(other, "refused");
    expect([await held(master), await held(other)]).toEqual([false, true]);
    await merge(ctx, master, other);
    expect(await held(master)).toBe(true);
  }

  // A consent without an address is one of the record and goes with it.
  const master = await person(ctx, "Master");
  const other = await person(ctx, "Other");
  await says(other, "obtained");
  await merge(ctx, master, other);
  expect(await held(master)).toBe(false);
  // Neither takes a merge a consent away that is there.
  const last = await person(ctx, "Last");
  await setBasis(ctx, "Contacts", [last], "contract");
  await merge(ctx, master, last);
  expect(await held(master)).toBe(false);
});

it("follows a record that was merged itself before the first merge was told", async () => {
  const { ctx } = await createTestOrganization();
  const [last, middle, first] = [
    await person(ctx, "Last"),
    await person(ctx, "Middle"),
    await person(ctx, "First"),
  ];
  await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO feed_posts
        (organization_id, author_user_id, body, record_module, record_id)
      VALUES (${ctx.orgId}, ${ctx.userId}, 'Text', 'Contacts', ${first})`),
  );
  let reached = () => {};
  const waits = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let go = () => {};
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  const told: string[] = [];
  const slow: RecordWriteObserver = {
    assertEditable: async () => {},
    async afterWrite(event) {
      if (!event.merged) return;
      if (!told.length) {
        reached();
        await held;
      }
      told.push(`${event.merged} ${event.record.id}`);
      await mergedReferencesObserver(ctx).afterWrite(event);
    },
  };
  const early = records(ctx, mergeObserver(ctx, slow)).merge("Contacts", {
    ...{ masterId: middle, duplicateIds: [first], values: {} },
  });
  await waits;
  await merge(ctx, last, middle);
  go();
  await early;
  expect(told).toEqual([`${first} ${middle}`, `${middle} ${last}`]);
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT record_id FROM feed_posts WHERE organization_id = ${ctx.orgId}`),
  );
  expect(rows).toEqual([{ record_id: last }]);
});
