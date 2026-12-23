import { afterEach, expect, it, vi } from "vitest";
import { defaultLanguage } from "./default-language";

afterEach(() => vi.unstubAllEnvs());

it("is Turkish unless the server is set to English", () => {
  vi.stubEnv("CRM_DEFAULT_LANGUAGE", undefined);
  expect(defaultLanguage()).toBe("tr");
  for (const value of ["", "tr", "de"]) expect(defaultLanguage(value)).toBe("tr");
  for (const value of ["en", " EN "]) expect(defaultLanguage(value)).toBe("en");
});
