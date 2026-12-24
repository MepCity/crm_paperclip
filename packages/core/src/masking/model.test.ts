import { describe, expect, it } from "vitest";
import {
  exitRule,
  isMaskable,
  looksMasked,
  MASK_STYLES,
  MASKED_TYPES,
  maskingInputSchema,
  maskValue,
  stylesOf,
  substitute,
} from "./model";

const mask = (type: string, style = "full", count: number | null = null) =>
  ({ type, style, count }) as Parameters<typeof maskValue>[0];

describe("a mask over a value", () => {
  it.each([
    ["everything", mask("text"), "TR33 0006 1005", "********"],
    ["the same for a short value", mask("text"), "7", "********"],
    ["the first characters", mask("phone", "first", 7), "+905321234567", "*******234567"],
    ["the last characters", mask("text", "last", 4), "ABCD-1234", "ABCD-****"],
    ["a value no longer than the mask", mask("text", "last", 4), "123", "****"],
    [
      "the name of an address",
      mask("email", "email_name"),
      "ayse@example.com",
      "*****@example.com",
    ],
    ["the domain of an address", mask("email", "email_domain"), "ayse@example.com", "ayse@*****"],
    ["an address without a domain", mask("email", "email_domain"), "ayse", "********"],
    ["a number", mask("currency"), 1250.5, "********"],
    ["a day", mask("date"), "2026-05-04", "********"],
    ["a style the kind of field does not have", mask("date", "last", 4), "2026-05-04", "********"],
    ["letters outside the basic plane", mask("text", "first", 3), "😀😀😀şğ", "***şğ"],
  ])("covers %s", (_what, rule, value, shown) => {
    expect(maskValue(rule, value)).toBe(shown);
  });

  it.each([null, "", undefined])("leaves an empty field empty: %s", (value) => {
    expect(maskValue(mask("text"), value as null)).toBe(value);
  });

  it("puts a value of the same kind in its place outside the application", () => {
    const outside = (type: string, value: string | number) =>
      maskValue({ ...mask(type), outside: true }, value);
    expect(outside("text", "secret")).toBe("*");
    expect(outside("date", "2026-05-04")).toBe("1600-01-01");
    expect(outside("datetime", "2026-05-04T10:00:00Z")).toBe("1600-01-01T00:00:00.000Z");
    expect(outside("currency", 5)).toBe(101010101);
    expect(outside("bigint", "5")).toBe("101010101");
  });

  it("knows every mask it makes, so that none is ever stored", () => {
    for (const type of MASKED_TYPES)
      for (const style of stylesOf(type)) {
        const count = style === "first" || style === "last" ? 3 : null;
        const value = type === "email" ? "ayse@example.com" : "0123456789";
        expect(looksMasked(type, maskValue(mask(type, style, count), value))).toBe(true);
        expect(looksMasked(type, substitute(type))).toBe(true);
      }
    expect(looksMasked("text", "2 * 3")).toBe(false);
    expect(looksMasked("currency", 100)).toBe(false);
  });
});

describe("the settings", () => {
  it("offers partial masks for texts, addresses and telephone numbers alone", () => {
    expect(stylesOf("email")).toEqual(MASK_STYLES);
    expect(stylesOf("phone")).toEqual(["full", "first", "last"]);
    for (const type of ["date", "currency", "website"]) expect(stylesOf(type)).toEqual(["full"]);
  });

  it("wants a number of characters exactly where it means something", () => {
    const input = (style: string, count: number | null) =>
      maskingInputSchema.safeParse({
        enabled: true,
        fields: { Leads: { Phone: { style, count, profiles: [] } } },
        exits: { thirdParty: "permission", api: "masked", export: "restrict" },
        templates: true,
      }).success;
    expect(input("last", 4)).toBe(true);
    expect(input("last", null)).toBe(false);
    expect(input("last", 2)).toBe(false);
    expect(input("full", 4)).toBe(false);
  });

  it("keeps to the strictest of nested ways out", () => {
    const exits = { thirdParty: "unmasked", api: "permission", export: "masked" } as const;
    expect(exitRule(exits, [])).toBeUndefined();
    expect(exitRule(exits, ["thirdParty"])).toBe("unmasked");
    expect(exitRule(exits, ["thirdParty", "export", "api"])).toBe("masked");
  });

  it("masks no names, no calculated values and no times the calendar needs", () => {
    const field = (apiName: string, more = {}) => ({
      apiName,
      dataType: "text" as const,
      readOnly: false,
      ...more,
    });
    expect(isMaskable("Leads", field("Phone", { dataType: "phone" }))).toBe(true);
    expect(isMaskable("Leads", field("Last_Name"))).toBe(false);
    expect(isMaskable("Deals", field("Deal_Name"), "Deal_Name")).toBe(false);
    expect(isMaskable("Deals", field("X", { readOnly: true }))).toBe(false);
    expect(isMaskable("Deals", field("Stage", { dataType: "picklist" }))).toBe(false);
    expect(isMaskable("Tasks", field("Due_Date", { dataType: "date" }))).toBe(false);
    expect(isMaskable("Deals", field("Closing_Date", { dataType: "date" }))).toBe(true);
  });
});
