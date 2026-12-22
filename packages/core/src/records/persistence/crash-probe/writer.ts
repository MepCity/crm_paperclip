/**
 * A second server process for the integration tests: opens one organization, waits for "go" and
 * creates leads. `crash` kills it without any cleanup at a chosen point of the first write.
 */
import { createInterface } from "node:readline";
import { createDb } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import type { OrgContext } from "../../../tenancy/types";
import { createFixtureRecordService, openRecordStore } from "../../fixture";
import { createRecordPersistence, installRecordPersistence } from "../index";
import { realObserver } from "./observers";

export type CrashPoint = "record-stored" | "journey-task-stored" | "observers-done";
export interface WriterInput {
  ctx: OrgContext;
  url: string;
  names: string[];
  crash?: CrashPoint;
}

const input = JSON.parse(process.argv[2] ?? "") as WriterInput;
const { ctx, names, crash } = input;
const die = () => process.kill(process.pid, "SIGKILL");

const db = createDb(input.url);
const real = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
installRecordPersistence(
  createRecordPersistence({
    repository: async () => ({
      ...real,
      async commit(orgId, revision, changes, locked) {
        if (crash === "observers-done" && changes.deletes.some((row) => row.kind === "event"))
          die();
        const next = await real.commit(orgId, revision, changes, locked);
        const stored = (kind: string, module: string) =>
          changes.upserts.some((row) => row.kind === kind && row.module === module);
        if (crash === "record-stored" && stored("event", "")) die();
        if (crash === "journey-task-stored" && stored("record", "Tasks")) die();
        return next;
      },
    }),
    demoRecords: false,
    firstUser: async (actor) => actor.userId,
    writeObserver: realObserver,
  }),
);
await openRecordStore(ctx);
console.log("ready");
const lines = createInterface({ input: process.stdin });
await new Promise((resolve) => lines.once("line", resolve));
const ids: string[] = [];
for (const name of names) {
  const record = await createFixtureRecordService(ctx, { writeObserver: realObserver(ctx) }).create(
    "Leads",
    { Last_Name: name, Company: "Writer" },
    { idempotencyKey: `writer:${name}` },
  );
  ids.push(record.id);
}
console.log(JSON.stringify(ids));
process.exit(0);
