import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isAddressAllowed, isAddressEntry } from "./addresses";
import {
  mergePasswordRules,
  mergeSessionRules,
  PASSWORD_PRESETS,
  type PasswordRules,
  passwordDemands,
  passwordFaults,
  policyRulesSchema,
  presetOf,
} from "./model";
import { qrCode } from "./qr";
import { createTotpSecret, matchTotp, totpAt, totpStep, totpUri } from "./totp";

describe("allowed addresses", () => {
  it("reads single addresses, networks and ranges, and nothing else", () => {
    for (const entry of [
      "192.0.2.7",
      "192.0.2.0/24",
      "192.0.2.10 - 192.0.2.20",
      "2001:db8::1",
      "2001:db8::/32",
      "2001:db8::1-2001:db8::ff",
    ])
      expect(isAddressEntry(entry), entry).toBe(true);
    for (const entry of [
      "",
      "ofis",
      "192.0.2",
      "192.0.2.256",
      "192.0.2.010",
      "192.0.2.0/33",
      "192.0.2.0/-1",
      "192.0.2.0/24/24",
      "192.0.2.20 - 192.0.2.10",
      "192.0.2.1 - 2001:db8::1",
      "2001:db8:::1",
      "1:2:3:4:5:6:7:8:9",
      "0.0.0.0/0",
      "::/0",
      "0.0.0.0 - 255.255.255.255",
    ])
      expect(isAddressEntry(entry), entry).toBe(false);
  });

  it("lets in exactly the addresses of the list", () => {
    const list = ["192.0.2.0/30", "198.51.100.10-198.51.100.12", "2001:db8:0:1::/64"];
    for (const address of [
      "192.0.2.0",
      "192.0.2.3",
      "198.51.100.12",
      "2001:DB8:0:1::9",
      "::ffff:192.0.2.1",
      "192.0.2.1:54321",
      "[2001:db8:0:1::9]:443",
    ])
      expect(isAddressAllowed(address, list), address).toBe(true);
    for (const address of [
      "192.0.2.4",
      "198.51.100.9",
      "198.51.100.13",
      "2001:db8:0:2::9",
      "unknown",
      "192.0.2.1, 203.0.113.5",
      "",
      null,
    ])
      expect(isAddressAllowed(address, list), String(address)).toBe(false);
  });
});

describe("password rules", () => {
  const rules: PasswordRules = {
    ...PASSWORD_PRESETS.strict,
    digits: 2,
    maxAgeDays: 90,
    history: 5,
  };

  it("names every rule a password breaks, with Turkish letters as letters", () => {
    expect(passwordFaults("kısa", rules).map(({ rule }) => rule)).toEqual([
      "length",
      "mixedCase",
      "digits",
      "specials",
    ]);
    expect(passwordFaults("İyi-bir şifre 42", rules)).toEqual([]);
    // A space, a letter of any alphabet or a digit is no special character.
    expect(passwordFaults("Öğretmen çayı 42", rules)).toEqual([{ rule: "specials", value: 1 }]);
    expect(passwordDemands(rules).map(({ rule }) => rule)).toEqual([
      "length",
      "mixedCase",
      "digits",
      "specials",
      "history",
    ]);
  });

  it("recognizes the ready-made strengths", () => {
    expect(presetOf({ ...PASSWORD_PRESETS.strong, maxAgeDays: 30, history: 1 })).toBe("strong");
    expect(presetOf(rules)).toBe("custom");
  });

  it("joins the rules of several organizations to the strictest", () => {
    const other: PasswordRules = {
      minLength: 20,
      mixedCase: false,
      digits: 0,
      specials: 3,
      maxAgeDays: 0,
      history: 0,
    };
    expect(mergePasswordRules([rules, other])).toEqual({
      minLength: 20,
      mixedCase: true,
      digits: 2,
      specials: 3,
      maxAgeDays: 90,
      history: 5,
    });
    expect(mergePasswordRules([])).toBeNull();
    expect(mergeSessionRules([{ maxDays: 7 }, { maxDays: 2, idleMinutes: 30 }, {}])).toEqual({
      maxDays: 2,
      idleMinutes: 30,
      maxSessions: undefined,
    });
  });

  it("stores no rule below the limits of the application", () => {
    const password = { ...rules, minLength: 9 };
    expect(policyRulesSchema.safeParse({ password }).success).toBe(false);
    expect(policyRulesSchema.safeParse({ session: { idleMinutes: 1 } }).success).toBe(false);
    expect(policyRulesSchema.safeParse({ addresses: ["ofis"] }).success).toBe(false);
    expect(policyRulesSchema.safeParse({ sms: true }).success).toBe(false);
  });
});

describe("codes of authenticator apps", () => {
  // The secret and the last six digits of the codes in RFC 6238, appendix B.
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ])("follows the standard at second %i", (seconds, code) => {
    expect(totpAt(secret, totpStep(new Date(seconds * 1000)))).toBe(code);
  });

  it("accepts a code one step early or late, but never a used one", () => {
    const now = new Date(1_800_000_000_000);
    const step = totpStep(now);
    for (const shift of [-1, 0, 1])
      expect(matchTotp(secret, totpAt(secret, step + shift), 0, now)).toBe(step + shift);
    for (const shift of [-2, 2])
      expect(matchTotp(secret, totpAt(secret, step + shift), 0, now)).toBeNull();
    expect(matchTotp(secret, totpAt(secret, step), step, now)).toBeNull();
    expect(matchTotp(secret, totpAt(secret, step + 1), step, now)).toBe(step + 1);
    for (const code of ["", "12345", "1234567", "12345a", "１２３４５６"])
      expect(matchTotp(secret, code, 0, now)).toBeNull();
  });

  it("makes a new secret each time and an address without spaces", () => {
    const made = new Set(Array.from({ length: 50 }, createTotpSecret));
    expect(made.size).toBe(50);
    for (const one of made) expect(one).toMatch(/^[A-Z2-7]{32}$/);
    expect(totpUri(secret, "a b@example.test", "Arslanlı CRM")).toBe(
      `otpauth://totp/Arslanl%C4%B1%20CRM:a%20b%40example.test?secret=${secret}&issuer=Arslanl%C4%B1%20CRM&algorithm=SHA1&digits=6&period=30`,
    );
  });
});

describe("QR codes", () => {
  // Each of these pictures was read back once with the system's own QR reader.
  it.each([
    ["A", 21, "177b3a1897a152ae"],
    ["x".repeat(60), 33, "c45dfc4eb9dcfa4d"],
    ["zç".repeat(120), 73, "967ecc42c4c659f9"],
    ["w".repeat(660), 97, "974d984c83b8e66d"],
  ])("draws %#", (text, size, hash) => {
    const rows = qrCode(text).map((row) => row.map(Number).join(""));
    expect(rows).toHaveLength(size);
    expect(createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 16)).toBe(hash);
  });

  it("refuses a text that does not fit", () => {
    expect(() => qrCode("w".repeat(700))).toThrow(RangeError);
  });
});
