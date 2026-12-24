import { expect, it } from "vitest";
import { ENTRY_KINDS } from "../records/persistence/state";
import { ENVIRONMENT_ENTRIES, STATE_KINDS } from "./kinds";

/** Records, what happened to them, what the application counts and what people keep for themselves. */
const DATA_ENTRIES = `
  record deleted_record tag tag_link deleted_tag_link idempotency counters sequence history deletion
  link lock territory_run assignment_tally blueprint_record unit_mark event
  preferred_deal_team record_share deal_team_left
`
  .trim()
  .split(/\s+/);

it("knows every kind of entry in the record store as configuration or as data", () => {
  const known = [
    ...STATE_KINDS.map(({ kind }) => kind),
    "made_module",
    "customization",
    ...ENVIRONMENT_ENTRIES,
    ...DATA_ENTRIES,
  ];
  // A new kind belongs into `kinds.ts`, or into the list above when it holds data.
  expect(ENTRY_KINDS.filter((kind) => !known.includes(kind))).toEqual([]);
  expect(known.filter((kind) => !ENTRY_KINDS.includes(kind))).toEqual([]);
  expect(new Set(known).size).toBe(known.length);
});
