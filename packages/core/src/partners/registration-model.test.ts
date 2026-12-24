import { describe, expect, it } from "vitest";
import {
  type ConflictModule,
  conflictsOf,
  DEFAULT_REGISTRATION_SETTINGS,
} from "./registration-model";

const registration = (extra = {}) => ({
  id: "1",
  fields: {
    Customer_Company: "Yıldız A.Ş.",
    Email: "ayse@yildiz.example",
    Phone: "0532 111 22 33",
    ...extra,
  },
});
const row = (fields: Record<string, unknown>, id = "9") => ({ id, fields: fields as never });
const why = (
  module: ConflictModule,
  fields: Record<string, unknown>,
  mine = registration(),
  settings = DEFAULT_REGISTRATION_SETTINGS,
) => conflictsOf(mine, settings, { [module]: [row(fields)] })[0]?.why ?? [];

describe("conflictsOf", () => {
  it.each<[string, ConflictModule, Record<string, unknown>, string[]]>([
    ["the same company in capitals", "Accounts", { Account_Name: "YILDIZ" }, ["company"]],
    ["another company", "Accounts", { Account_Name: "Yıldızlar" }, []],
    ["a phone without its country", "Accounts", { Phone: "+90 (532) 111-22-33" }, ["phone"]],
    ["a web address", "Accounts", { Website: "https://www.yildiz.example/tr" }, ["domain"]],
    ["the same person", "Contacts", { Email: "AYSE@yildiz.example" }, ["email", "domain"]],
    ["a colleague", "Contacts", { Email: "can@yildiz.example" }, ["domain"]],
    ["an empty contact", "Contacts", { Email: null, Phone: "" }, []],
    ["an open registration", "Deal_Registrations", { Customer_Company: "Yıldız" }, ["company"]],
    [
      "a rejected registration",
      "Deal_Registrations",
      { Customer_Company: "Yıldız", Status: "Rejected" },
      [],
    ],
  ])("%s", (_, module, fields, expected) => {
    expect(why(module, fields)).toEqual(expected);
  });

  it("does not take a public mail service for a company, or nothing for a match", () => {
    const mine = registration({ Email: "a@gmail.com", Phone: "", Customer_Company: "A" });
    expect(why("Contacts", { Email: "b@gmail.com" }, mine)).toEqual([]);
    expect(why("Accounts", { Account_Name: "", Phone: "" }, mine)).toEqual([]);
  });

  it("looks only where and at what it was told to", () => {
    const same = { Account_Name: "Yıldız", Phone: "0532 111 22 33" };
    const settings = { ...DEFAULT_REGISTRATION_SETTINGS, checks: ["phone" as const] };
    expect(why("Accounts", same, registration(), settings)).toEqual(["phone"]);
    expect(
      why("Accounts", same, registration(), { ...DEFAULT_REGISTRATION_SETTINGS, modules: [] }),
    ).toEqual([]);
  });
});
