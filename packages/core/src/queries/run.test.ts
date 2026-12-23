import { expect, it } from "vitest";
import type { FieldDefinition, RecordData } from "../records/contract";
import { type QueryRecords, runQuery } from "./run";

const field = (apiName: string, dataType: string) =>
  ({ apiName, label: apiName, dataType }) as unknown as FieldDefinition;
const module = {
  apiName: "Leads",
  fields: [field("Last_Name", "text"), field("City", "text"), field("Size", "integer")],
};
const COUNT = 50_000;
/** As the engine gives them: read one after the other, `null` for one the person may not see. */
function* large(): Generator<RecordData | null> {
  for (let index = 0; index < COUNT; index++)
    yield index % 1000 === 999
      ? null
      : {
          id: String(1_000_000 + index),
          fields: {
            Last_Name: `Name ${(index * 7919) % COUNT}`,
            City: `City ${index % 7}`,
            Size: index % 100,
          },
        };
}
const records = {
  getModule: async () => module,
  scan: async () => large(),
} as unknown as QueryRecords;

/** The longest time that other work of the process had to wait. */
async function longestWait(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  let over = false;
  const beat = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (!over) setImmediate(beat);
  };
  setImmediate(beat);
  await work();
  over = true;
  beat();
  return longest;
}

it("lets other work in while it reads, sorts and groups 50,000 records", async () => {
  const options = { timeZone: "Europe/Istanbul", milliseconds: 60_000 };
  let sorted: Awaited<ReturnType<typeof runQuery>> | undefined;
  let grouped: typeof sorted;
  const waits = [
    await longestWait(async () => {
      sorted = await runQuery(
        records,
        "select id, Last_Name from Leads where City like '%City%' order by Last_Name desc limit 3",
        options,
      );
    }),
    await longestWait(async () => {
      grouped = await runQuery(
        records,
        "select City, COUNT(id), SUM(Size) from Leads group by City order by City",
        options,
      );
    }),
  ];
  expect(sorted?.rows).toHaveLength(3);
  expect(sorted?.more).toBe(true);
  expect(grouped?.rows).toHaveLength(7);
  expect(grouped?.rows.reduce((sum, row) => sum + Number(row[1]), 0)).toBe(COUNT - COUNT / 1000);
  // Turns are given every 10 ms; the rest is room for a busy computer.
  expect(Math.max(...waits)).toBeLessThan(250);
}, 60_000);

it("ends a query that takes too long", async () => {
  await expect(
    runQuery(records, "select id from Leads order by City", {
      timeZone: "UTC",
      milliseconds: 1,
    }),
  ).rejects.toMatchObject({ messageKey: "queryTime" });
});
