import pg from "pg";
import { afterAll, beforeAll, inject } from "vitest";
import { createWorkerDatabase } from "./testing";

let worker: Awaited<ReturnType<typeof createWorkerDatabase>> | undefined;

/**
 * One connection runs one query at a time. The driver queues a second one, so the work of a
 * transaction goes on after its first failure, and it only warns from the third on. Here every
 * such call fails the file, with the place it came from.
 */
const overlapping = new Set<string>();
const client = pg.Client.prototype as unknown as {
  query: (this: { _activeQuery: unknown; _queryQueue: unknown[] }, ...args: unknown[]) => unknown;
};
const query = client.query;
client.query = function (...args) {
  if (this._activeQuery || this._queryQueue.length > 0)
    overlapping.add(new Error("A query began while its connection was busy").stack ?? "");
  return query.apply(this, args);
};

// Every Vitest worker (one per test file) gets its own clone of the migrated template.
beforeAll(async () => {
  const workerId = `${process.env.VITEST_POOL_ID ?? "0"}_${process.env.VITEST_WORKER_ID ?? "0"}`;
  worker = await createWorkerDatabase(inject("crmAdminUrl"), workerId);
  process.env.DATABASE_URL = worker.url;
});

/** Work that follows a write goes on after the last test; its connections are not cut off. */
async function settled(database: string) {
  const admin = new pg.Client({ connectionString: inject("crmAdminUrl") });
  await admin.connect();
  try {
    for (const end = Date.now() + 5_000; Date.now() < end; ) {
      const { rowCount } = await admin.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND state <> 'idle'",
        [database],
      );
      if (!rowCount) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    await admin.end();
  }
}

afterAll(async () => {
  if (worker) await settled(worker.name);
  await worker?.drop();
  if (overlapping.size > 0) throw new Error([...overlapping].join("\n\n"));
});
