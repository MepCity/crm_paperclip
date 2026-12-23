import { describe, expect, it } from "vitest";
import { isValidPhone, isValidWebsite } from "./contact-values";

describe("phone and website rules", () => {
  it("accepts usual phone numbers and refuses text", () => {
    for (const value of [
      "",
      "555-0100",
      "+90 (212) 555 01 23",
      "0212.555.01.23",
      "555 0100 x12",
      "555 0100 ext. 7",
      "0212 555 01 01 dahili 12",
    ])
      expect(isValidPhone(value), value).toBe(true);
    for (const value of ["abc!!", "12", "555-0100 call me", "++90 555", "phone"])
      expect(isValidPhone(value), value).toBe(false);
  });

  it("accepts web addresses and refuses free text or other schemes", () => {
    for (const value of [
      "",
      "www.example.com",
      "https://example.com.tr/path?q=1",
      "http://localhost:3000",
      "örnek.com.tr",
      "HTTPS://Example.com",
    ])
      expect(isValidWebsite(value), value).toBe(true);
    for (const value of [
      "not a url",
      "example",
      "javascript:alert(1)",
      "ftp://example.com",
      "https://",
    ])
      expect(isValidWebsite(value), value).toBe(false);
  });
});
