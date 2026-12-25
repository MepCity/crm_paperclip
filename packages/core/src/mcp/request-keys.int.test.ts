import { createDb, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { type OrgContext, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { pruneRequestKeys, REQUEST_KEY_HOURS, RequestKeyTaken, requestKeys } from "./request-keys";
import { sha256 } from "./secrets";

let ctx: OrgContext;
beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
});

const age = (hours: number) =>
  withOrg(ctx, (tx) =>
    tx.execute(
      sql`UPDATE mcp_request_keys SET created_at = now() - make_interval(hours => ${hours})`,
    ),
  );
const count = async () =>
  withOrg(ctx, async (tx) =>
    Number((await tx.execute(sql`SELECT count(*) AS n FROM mcp_request_keys`)).rows[0]?.n),
  );

describe("the keys of repeated calls", () => {
  it("lead to the record for a day and are cleaned afterwards", async () => {
    await requestKeys(ctx, "first-key").note("a", "11");
    expect(await requestKeys(ctx, "first-key").find("a")).toBe("11");
    expect(await requestKeys(ctx, "first-key").find("b")).toBeUndefined();
    expect(await requestKeys(ctx, "other-key").find("a")).toBeUndefined();
    await expect(requestKeys(ctx, "first-key").note("a", "12")).rejects.toThrow(RequestKeyTaken);

    await age(REQUEST_KEY_HOURS - 1);
    await pruneRequestKeys(ctx.orgId);
    expect(await requestKeys(ctx, "first-key").find("a")).toBe("11");
    await age(REQUEST_KEY_HOURS + 1);
    // Over, also while nobody has cleaned yet; its place can be taken.
    expect(await requestKeys(ctx, "first-key").find("a")).toBeUndefined();
    await requestKeys(ctx, "first-key").note("a", "13");
    expect(await requestKeys(ctx, "first-key").find("a")).toBe("13");
    await requestKeys(ctx, "old-key").note("a", "14");
    await age(REQUEST_KEY_HOURS + 1);
    await requestKeys(ctx, "new-key").note("a", "15");
    await pruneRequestKeys(ctx.orgId);
    expect(await count()).toBe(1);
  });

  it("belong to one person of one organization", async () => {
    const { ctx: other } = await createTestOrganization();
    const { ctx: colleague } = await addAccessTestMember(ctx);
    await requestKeys(ctx, "shared-key").note("a", "21");
    for (const who of [colleague, other, { ...ctx, orgId: other.orgId }]) {
      expect(await requestKeys(who, "shared-key").find("a")).toBeUndefined();
      await requestKeys(who, "shared-key").note("a", "22");
      await requestKeys(who, "shared-key").forget("a");
    }
    expect(await requestKeys(ctx, "shared-key").find("a")).toBe("21");
  });

  it("hold nothing from which a value could be guessed", async () => {
    await requestKeys(ctx, "secret-key").note("Yılmaz", "31");
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(
        sql`SELECT request_hash, content_hash FROM mcp_request_keys WHERE record_id = '31'`,
      ),
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(sha256("Yılmaz"));
    expect(JSON.stringify(rows)).not.toContain(sha256("secret-key"));
  });

  it("are stored together with the record or not at all", async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    const db = createDb(url.toString());
    const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
    installRecordPersistence(
      createRecordPersistence({
        repository: async () => repository,
        demoRecords: false,
        firstUser: async (who) => who.userId,
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { ctx: own } = await createTestOrganization();
      const records = createFixtureRecordService(own);
      const make = (key: ReturnType<typeof requestKeys>) =>
        records.create(
          "Tasks",
          { Subject: "Bir" },
          { alongside: (tx, id) => key.note("c", id, tx) },
        );
      const { id } = await make(requestKeys(own, "both-key"));
      expect(await requestKeys(own, "both-key").find("c")).toBe(id);
      // As another server process that did not know of the first one.
      await expect(make(requestKeys(own, "both-key"))).rejects.toThrow(RequestKeyTaken);
      const { rows } = await withOrg(own, (tx) =>
        tx.execute(sql`SELECT entry_key FROM record_store_entries
          WHERE organization_id = ${own.orgId} AND kind = 'record' AND module = 'Tasks'`),
      );
      expect(rows).toEqual([{ entry_key: id }]);
      expect((await records.create("Tasks", { Subject: "İki" })).id).not.toBe(id);
    } finally {
      installRecordPersistence(undefined);
      await db.$client.end();
    }
  });
});
