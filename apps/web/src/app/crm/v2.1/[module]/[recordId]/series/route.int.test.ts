import { systemOrgContext, withOrg } from "@crm/core";
import { topUpSeries } from "@crm/core/activity-automation";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, schema } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { expect, it, onTestFinished } from "vitest";
import { getRecordService } from "@/lib/records";
import { activityAutomation } from "@/server/automation/records";
import * as series from "./route";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

/** Keeps the records in the database, as in use; a write is then one commit with one report. */
async function storeRecords() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  const db = createDb(url.toString());
  onTestFinished(async () => {
    installRecordPersistence(undefined);
    await closeDb(db);
  });
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
}

it.each([
  ["stored records", true],
  ["records in memory", false],
])(
  "saves an occurrence and the later ones in one request, or none of them: %s",
  async (_, stored) => {
    if (stored) await storeRecords();
    const { ctx, admin } = await createTestOrganization();
    const records = getRecordService(ctx);
    const far = (day: number) => `2080-01-0${day}`;
    const first = await records.create("Tasks", {
      ...{ Subject: "Water plants", Owner: ctx.userId, Due_Date: far(1) },
      Recurring_Activity: { RRULE: "FREQ=DAILY;INTERVAL=1;COUNT=3" },
    });
    const made = async () =>
      (
        await withOrg(systemOrgContext(ctx.orgId), (tx) =>
          tx.select().from(schema.activityOccurrences),
        )
      ).filter(({ organizationId }) => organizationId === ctx.orgId);
    const [own] = await made();
    await topUpSeries(activityAutomation, ctx.orgId, own?.seriesId ?? "");
    const ids = (await made()).map(({ recordId }) => recordId);
    expect(ids).toHaveLength(3);
    const subjects = () =>
      Promise.all(ids.map(async (id) => (await records.get("Tasks", id)).fields.Subject));
    const save = async (body: object) => {
      const headers = new Headers(admin.headers);
      headers.set("X-CRM-ORG", ctx.orgSlug);
      headers.set("Origin", appOrigin);
      const response = await series.POST(
        new Request(`${appOrigin}/crm/v2.1/Tasks/${first.id}/series`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ module: "Tasks", recordId: first.id }) },
      );
      return { status: response.status, body: await response.json() };
    };
    const change = {
      fields: ["Subject"],
      data: [{ Subject: "Water trees" }],
      seen: { Subject: "Water plants" },
    };
    const later = ids.find((id) => id !== first.id) ?? "";
    await records.locking.configure("Tasks", {
      ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
      ...{ restrictedActions: ["edit"], editableFields: [] },
    });
    await records.locking.lock("Tasks", later, "Checked");
    expect((await save(change)).status).toBe(403);
    expect(await subjects()).toEqual(Array(3).fill("Water plants"));
    await records.locking.unlock("Tasks", later);
    // Somebody else changed it since the form was opened.
    expect((await save({ ...change, seen: { Subject: "Water grass" } })).status).toBe(409);
    expect(await subjects()).toEqual(Array(3).fill("Water plants"));
    expect(await save(change)).toEqual({ status: 200, body: { updated: 2 } });
    expect(await subjects()).toEqual(Array(3).fill("Water trees"));
    // Without a change of its own it still copies what is saved.
    expect((await save({ fields: ["Subject"] })).status).toBe(200);
    expect((await save({ fields: [] })).status).toBe(400);
  },
);
