import { expect, it } from "vitest";
import { demoRecordsEnabled } from "./record-persistence";

it("adds synthetic records only outside production unless told otherwise", () => {
  expect(demoRecordsEnabled({ NODE_ENV: "development" })).toBe(true);
  expect(demoRecordsEnabled({ NODE_ENV: "production" })).toBe(false);
  expect(demoRecordsEnabled({ NODE_ENV: "production", CRM_DEMO_RECORDS: "1" })).toBe(true);
  expect(demoRecordsEnabled({ NODE_ENV: "development", CRM_DEMO_RECORDS: "0" })).toBe(false);
});
