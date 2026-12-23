import { describe, expect, it } from "vitest";
import { isValidPhone, isValidWebsite } from "./contact-values";

describe("phone and website rules", () => {
  it("accepts every phone number the reference pattern takes", () => {
    for (const value of [
      "",
      "9900000000",
      "91(987)654321",
      "555-0100",
      "+90 (212) 555 01 23",
      "(0212) 555-01-23",
      "0212.555.01.23",
      "555 0100 x12",
      "555 0100 ext. 7",
      "0212 555 01 01 dahili 12",
      "555 0100,,12#",
      "555;12#34",
      "12",
      "1-800-FLOWERS",
      " 555 0100 ",
    ])
      expect(isValidPhone(value), value).toBe(true);
  });

  it("refuses the characters and separators the reference pattern refuses", () => {
    for (const value of ["abc!!", "++90 555", "555/0100", "-555", "555--0100", "(555", "()", "ş12"])
      expect(isValidPhone(value), value).toBe(false);
  });

  it("accepts web addresses and refuses free text or other schemes", () => {
    for (const value of [
      "",
      "www.example.com",
      "https://www.example.com",
      "https://example.com.tr/path?q=1",
      "HTTPS://Example.com",
      "ftp://example.com",
      "http://example.com:8080/a",
      "örnek.com.tr",
      "my-site.example?x=1",
    ])
      expect(isValidWebsite(value), value).toBe(true);
    for (const value of [
      "not a url",
      "example",
      "http://localhost:3000",
      "javascript:alert(1.5)",
      "mailto:a@example.com",
      "https://",
      "a..b",
    ])
      expect(isValidWebsite(value), value).toBe(false);
  });

  it("answers hostile input at once", () => {
    const started = performance.now();
    isValidPhone(`${"1".repeat(5000)}!`);
    isValidPhone(`${"(1)".repeat(2000)}!`);
    isValidPhone(`${"1,".repeat(2000)}!`);
    isValidWebsite(`a.b${"/".repeat(5000)}\nx`);
    isValidWebsite(`${"a.".repeat(5000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
