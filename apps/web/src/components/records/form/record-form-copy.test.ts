import { describe, expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { RECORD_FORM_COPY } from "./record-form-copy";

const english = translator("en");

describe("RECORD_FORM_COPY", () => {
  it("provides expected copy strings for form actions and labels", () => {
    expect(english(RECORD_FORM_COPY.copyAddress)).toBe("Copy Address");
    expect(english(RECORD_FORM_COPY.clearAll)).toBe("Clear All");
    expect(english(RECORD_FORM_COPY.currencyInformation)).toBe("Currency information");
    expect(english(RECORD_FORM_COPY.coordinatesFallback)).toBe("Coordinates");
    expect(english(RECORD_FORM_COPY.longitudeFallback)).toBe("Longitude");
  });

  it("contains exactly the expected set of keys", () => {
    const keys = Object.keys(RECORD_FORM_COPY);
    expect(keys.sort()).toEqual([
      "clearAll",
      "coordinatesFallback",
      "copyAddress",
      "currencyInformation",
      "longitudeFallback",
    ]);
  });

  it("has non-empty trimmed string values for every key", () => {
    for (const key of Object.values(RECORD_FORM_COPY)) {
      const value = english(key);
      expect(typeof value).toBe("string");
      expect(value.length).toBeGreaterThan(0);
      expect(value.trim()).toBe(value);
    }
  });

  it("preserves object shape without missing or undefined properties", () => {
    expect(RECORD_FORM_COPY).toHaveProperty("copyAddress");
    expect(RECORD_FORM_COPY).toHaveProperty("clearAll");
    expect(RECORD_FORM_COPY).toHaveProperty("currencyInformation");
    expect(RECORD_FORM_COPY).toHaveProperty("coordinatesFallback");
    expect(RECORD_FORM_COPY).toHaveProperty("longitudeFallback");
    expect(Object.values(RECORD_FORM_COPY)).not.toContain(undefined);
    expect(Object.values(RECORD_FORM_COPY)).not.toContain(null);
  });
});
