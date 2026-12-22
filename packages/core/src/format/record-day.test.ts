import { describe, expect, it } from "vitest";
import {
  DOTTED_DAY_FIRST_FORMAT,
  formatDate,
  formatDateTime,
  formatNumericDate,
  formatOptionsFromOrganization,
  isRecordDay,
  isRecordInstant,
} from "./index";

const format = {
  ...formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT),
  timeZone: "Europe/Istanbul",
};

describe("record days", () => {
  it.each(["1900-01-01", "2024-02-29", "2100-12-31"])("accepts %s", (day) => {
    expect(isRecordDay(day)).toBe(true);
    expect(isRecordInstant(`${day}T00:00:00.000Z`)).toBe(true);
  });
  it.each(["0006-12-31", "0026-12-31", "1899-12-31", "2101-01-01", "2026-02-30", "26-12-31", ""])(
    "refuses %s",
    (day) => {
      expect(isRecordDay(day)).toBe(false);
      expect(isRecordInstant(`${day}T00:00:00.000Z`)).toBe(false);
    },
  );
});

it("still shows odd dates that are already stored", () => {
  expect(formatDate("0006-12-31", format)).toBe("31.12.0006");
  expect(formatNumericDate("0006-12-31", format)).toBe("31.12.0006");
  expect(formatDateTime("0006-12-31T10:00:00Z", format)).toContain("31.12.0006");
  expect(formatDate("2026-02-30", format)).toBe("2026-02-30");
  expect(formatDateTime("2026-02-30T10:00:00Z", format)).toBe("2026-02-30T10:00:00Z");
});
