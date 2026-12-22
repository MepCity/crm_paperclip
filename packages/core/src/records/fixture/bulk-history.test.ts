import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { RecordHistoryEvent } from "../history";
import { createFixtureRecordService } from "./index";

describe("bulk operations in the timeline", () => {
  const service = createFixtureRecordService(
    { orgId: randomUUID(), orgSlug: "bulk", orgName: "Synthetic", userId: "user", role: "admin" },
    { listMemberIds: async () => ["user", "other"] },
  );
  const accounts = async () => {
    const ids: string[] = [];
    for (const Account_Name of ["One", "Two", "Three"])
      ids.push((await service.create("Accounts", { Account_Name })).id);
    return ids;
  };
  /** The entries of one kind, one list per record. */
  const entries = (ids: readonly string[], kind: RecordHistoryEvent["kind"]) =>
    Promise.all(
      ids.map(async (id) =>
        (await service.history.list("Accounts", id, { perPage: 100 })).events.filter(
          (event) => event.kind === kind,
        ),
      ),
    );
  const oneOperation = (lists: RecordHistoryEvent[][], mechanism: string) => {
    expect(lists.map((list) => list.length)).toEqual([1, 1, 1]);
    expect(new Set(lists.flat().map((event) => event.operationId)).size).toBe(1);
    expect(new Set(lists.flat().map((event) => event.mechanism))).toEqual(new Set([mechanism]));
  };

  it("mass update names the changed field on every record", async () => {
    const ids = await accounts();
    await service.massUpdate("Accounts", ids, { Industry: "Data/Telecom OEM" });
    const lists = await entries(ids, "fields_updated");
    oneOperation(lists, "mass_update");
    for (const [event] of lists)
      expect(event?.changes.map((change) => [change.apiName, change.new])).toEqual([
        ["Industry", "Data/Telecom OEM"],
      ]);
  });

  it("owner change names the old and new owner on every record", async () => {
    const ids = await accounts();
    await service.changeOwner("Accounts", ids, "other");
    const lists = await entries(ids, "fields_updated");
    oneOperation(lists, "change_owner");
    for (const [event] of lists)
      expect(event?.changes.map((change) => [change.apiName, change.old, change.new])).toEqual([
        ["Owner", "user", "other"],
      ]);
  });

  it("mass delete and restore both stay in the timeline of every record", async () => {
    const ids = await accounts();
    await service.delete("Accounts", ids);
    const bin = await service.recycleBin.list({ perPage: 100 });
    await service.recycleBin.restore(bin.entries.map((entry) => entry.id));
    oneOperation(await entries(ids, "record_deleted"), "delete");
    oneOperation(await entries(ids, "record_restored"), "restore");
  });
});
