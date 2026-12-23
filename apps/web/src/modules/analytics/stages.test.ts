import { expect, it } from "vitest";
import { matchesStage, stageVisits, summarizeStages } from "./stages";

const now = new Date("2026-03-11T00:00:00Z");
const spec = { field: "Stage", won: ["Won"], lost: ["Lost"], days: 2 };
const offered = ["A", "B", "Won", "Lost"];
const at = (day: number) => `2026-03-${String(day).padStart(2, "0")}T00:00:00Z`;
const record = (
  id: string,
  created: number,
  start: string | null,
  ...moves: [number, string][]
) => {
  let old = start;
  const changes = moves.map(([day, next]) => {
    const change = { at: at(day), old, new: next };
    old = next;
    return change;
  });
  return {
    complete: true,
    visits: stageVisits({ id, stage: old, created: at(created) }, { complete: true, changes }),
  };
};

it("counts every stay, also when a record comes back", () => {
  const records = [
    // A for 1 day, B for 4 days, back to A for 2 days, then won.
    record("one", 1, "A", [2, "B"], [6, "A"], [8, "Won"]),
    // Still in A since yesterday.
    record("two", 10, "A"),
    // In B for nine days, and nobody moved it.
    record("three", 1, "A", [2, "B"]),
    record("four", 5, "A", [6, "Lost"]),
    // A value the picklist no longer has.
    record("five", 1, "Gone"),
  ];
  const summary = summarizeStages(records, offered, spec, now);
  expect(summary).toMatchObject({ records: 5, won: 1, lost: 1, outside: 1, incomplete: 0 });
  expect(summary.rows).toEqual([
    {
      stage: "A",
      total: 5,
      counts: { moved: 4, delayed: 0, waiting: 1, stalled: 0 },
      forward: 3,
      won: 1,
      lost: 1,
    },
    {
      stage: "B",
      total: 2,
      counts: { moved: 0, delayed: 1, waiting: 0, stalled: 1 },
      forward: 0,
      won: 0,
      lost: 0,
    },
  ]);
  // Every element lists as many stays as it counts.
  const visits = records.flatMap((item) => item.visits);
  for (const row of summary.rows)
    for (const [part, count] of [
      [undefined, row.total],
      ["won", row.won],
      ["lost", row.lost],
      ...Object.entries(row.counts),
    ] as [string | undefined, number][])
      expect(
        visits.filter((v) => v.stage === row.stage && matchesStage(v, part, spec, now)).length,
      ).toBe(count);
});

it("uses the days of a stage where it has its own, and leaves out records created as won", () => {
  const each = { ...spec, eachDays: { B: 20 } };
  const { rows, won, outside } = summarizeStages(
    [record("one", 1, "A", [2, "B"]), record("two", 1, "Won")],
    offered,
    each,
    now,
  );
  expect(rows[1]?.counts).toMatchObject({ waiting: 1, stalled: 0 });
  expect([rows[0]?.total, won, outside]).toEqual([1, 1, 0]);
});
