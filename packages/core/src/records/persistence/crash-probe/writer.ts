/**
 * A second server process for the integration tests: opens one organization, waits for "go" and
 * creates leads. `crash` kills it without any cleanup at a chosen point of the first write.
 */
import { createInterface } from "node:readline";
import { createDb } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import type { AppError } from "../../../errors";
import type { OrgContext } from "../../../tenancy/types";
import { createFixtureRecordService, openRecordStore } from "../../fixture";
import { MadeModuleService, madeStepsInDatabase } from "../../fixture/made";
import { createRecordPersistence, installRecordPersistence } from "../index";
import { realObserver } from "./observers";

export type CrashPoint =
  | "record-stored"
  | "journey-task-stored"
  | "observers-done"
  /** A rule's run is stored, its first change of the record is not. */
  | "rule-started"
  /** A rule changed the record; neither its log nor the rules it starts know. */
  | "rule-change-stored"
  | "record-deleted"
  /** A quote is converted; the order and its stock change are not stored yet. */
  | "order-not-stored"
  | "order-stored"
  /** A made module is stored, the rights to it are not. */
  | "module-stored";
export interface WriterInput {
  ctx: OrgContext;
  url: string;
  names: string[];
  crash?: CrashPoint;
  /** Deletes this lead instead of creating any. */
  remove?: string;
  /** Converts this quote to a sales order instead. */
  convert?: string;
  /** Makes a module with this name for these profiles. */
  module?: { singular: string; plural: string; profileIds: string[] };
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
        // Only a rule edits the lead again after it was created.
        const lead = changes.upserts.find((row) => row.kind === "record" && row.module === "Leads");
        const byRule = lead?.json.includes("by rule") === true;
        if (crash === "rule-started" && byRule) die();
        const order = changes.upserts.some(
          (row) => row.kind === "record" && row.module === "Sales_Orders",
        );
        if (crash === "order-not-stored" && order) die();
        const next = await real.commit(orgId, revision, changes, locked);
        const stored = (kind: string, module: string) =>
          changes.upserts.some((row) => row.kind === kind && row.module === module);
        if (crash === "order-stored" && order) die();
        if (crash === "module-stored" && stored("made_module", "")) die();
        if (crash === "record-stored" && stored("event", "")) die();
        if (crash === "journey-task-stored" && stored("record", "Tasks")) die();
        if (crash === "rule-change-stored" && byRule) die();
        if (crash === "record-deleted" && stored("event", "")) die();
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
if (input.remove)
  await createFixtureRecordService(ctx, { writeObserver: realObserver(ctx) }).delete("Leads", [
    input.remove,
  ]);
if (input.convert)
  ids.push(
    await createFixtureRecordService(ctx, { writeObserver: realObserver(ctx) }).convertDocument(
      "Quotes",
      input.convert,
      "Sales_Orders",
    ),
  );
if (input.module)
  ids.push(
    await new MadeModuleService(ctx, { steps: madeStepsInDatabase, builtInNames: new Map() })
      .create(input.module)
      .then(
        (made) => made.apiName,
        (error) => (error as AppError).messageKey ?? String(error),
      ),
  );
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
