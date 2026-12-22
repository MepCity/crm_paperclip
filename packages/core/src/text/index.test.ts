import { describe, expect, it } from "vitest";
import { compareText, containsText, foldCase, sameText } from ".";

describe("shared text comparison", () => {
  it.each([
    ["istanbul", "İSTANBUL"],
    ["İstanbul", "ISTANBUL"],
    ["ILGAZ", "ılgaz"],
    ["ŞAHİN", "Şahin"],
    ["ÇÖĞÜŞ", "çöğüş"],
    ["INFO", "info"],
    ["info@MAIL.com", "INFO@mail.COM"],
  ])("treats %s and %s as the same text", (left, right) => {
    expect(sameText(left, right)).toBe(true);
    expect(containsText(`x ${left} y`, right)).toBe(true);
  });

  it("folds a decomposed dotted capital and a stray combining dot", () => {
    expect(foldCase("I\u0307zmir")).toBe("izmir");
    expect(foldCase("i\u0307zmir")).toBe("izmir");
    expect(foldCase("S\u0327ahin")).toBe("şahin");
  });

  it("stays accent sensitive", () => {
    expect(sameText("Sahin", "Şahin")).toBe(false);
  });

  it("orders text by the Turkish alphabet, ignoring case", () => {
    const names = ["Zebra", "ılgaz", "Çınar", "Şahin", "Cem", "Öz", "İstanbul", "Oya", "Isparta"];
    expect(names.sort(compareText)).toEqual([
      "Cem",
      "Çınar",
      "ılgaz",
      "Isparta",
      "İstanbul",
      "Oya",
      "Öz",
      "Şahin",
      "Zebra",
    ]);
    expect(compareText("ALPHA", "alpha")).toBe(0);
  });
});
