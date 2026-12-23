/**
 * A second server process for the integration tests: works on one organization as its own server
 * would. Every line on stdin is one task, answered with one line.
 */
import { createInterface } from "node:readline";
import { createDb } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import type { CustomizationCommand } from "../../../customization/commands";
import { CustomizationService } from "../../../customization/service";
import type { OrgContext } from "../../../tenancy/types";
import { createFixtureRecordService, openRecordStore } from "../../fixture";
import { fixtureCustomizationPort } from "../../fixture/metadata-projection";
import { createRecordPersistence, installRecordPersistence } from "../index";

export type NeighbourTask =
  /** A member of the record service, such as `links.add`, and its arguments. */
  { call: string; args: unknown[] } | { customize: CustomizationCommand; module: string };

const { ctx, url } = JSON.parse(process.argv[2] ?? "") as { ctx: OrgContext; url: string };
const db = createDb(url);
const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
installRecordPersistence(
  createRecordPersistence({
    repository: async () => repository,
    demoRecords: false,
    firstUser: async (actor) => actor.userId,
  }),
);
await openRecordStore(ctx);

async function run(task: NeighbourTask): Promise<unknown> {
  const service = createFixtureRecordService(ctx);
  if ("customize" in task) {
    const { revision } = await service.getModuleProjection(task.module);
    return new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      task.module,
      { expectedRevision: revision, command: task.customize },
      [task.customize.type],
    );
  }
  let owner: unknown;
  let member: unknown = service;
  for (const name of task.call.split(".")) {
    owner = member;
    member = (member as Record<string, unknown>)[name];
  }
  return (member as (...args: unknown[]) => unknown).apply(owner, task.args);
}

console.log("ready");
for await (const line of createInterface({ input: process.stdin })) {
  const answer = await run(JSON.parse(line)).then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.message }),
  );
  console.log(JSON.stringify(answer));
}
process.exit(0);
