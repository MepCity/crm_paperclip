import { randomUUID } from "node:crypto";
import type { RecordData } from "../records/contract";
import { fixtureHistoryStore } from "../records/fixture/history-store";
import { openRecordStore, readyStore } from "../records/fixture/open-store";
import type { FixtureStore } from "../records/fixture/store";
import type { OrgContext } from "../tenancy/types";
import type { BlueprintEvent } from "./process";

/** Blueprints live beside the records, so a change of both is one commit in one write queue. */
export async function blueprintStore(ctx: OrgContext, now: () => Date): Promise<FixtureStore> {
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  if (!store) throw new Error("Organization records are not open.");
  return store;
}

export const storedRecord = (store: FixtureStore, module: string, id: string) =>
  store.modules.get(module)?.records.get(id);

export const ownerOf = (record: RecordData): string | null => {
  const owner = record.fields.Owner;
  return typeof owner === "string" && owner ? owner : null;
};

/** Puts steps no record write made (a setup change moved the records) into their timelines. */
export function appendBlueprintEvents(
  store: FixtureStore,
  actor: { id: string; name: string },
  now: Date,
  events: readonly BlueprintEvent[],
): void {
  if (!events.length) return;
  const operationId = randomUUID();
  const sequence = store.sequence + 1;
  const history = new Map(store.history);
  fixtureHistoryStore(history).appendBatch(
    events.map(({ module, recordId, payload }, ordinal) => ({
      id: randomUUID(),
      schemaVersion: 1,
      stream: { module, recordId },
      subject: { module, recordId },
      kind: "blueprint_action",
      actor,
      occurredAt: now.toISOString(),
      sequence,
      operationId,
      ordinal,
      source: "blueprint",
      mechanism: "blueprint",
      changes: [],
      payload,
    })),
  );
  store.history = history;
  store.sequence = sequence;
}
