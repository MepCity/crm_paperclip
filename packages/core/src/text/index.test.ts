import { describe, expect, it } from "vitest";
import {
  compareText,
  containsText,
  decodeTextFile,
  findsText,
  foldCase,
  hasWordStart,
  sameText,
  searchKey,
  searchTerms,
} from ".";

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

describe("finding text", () => {
  it.each([
    ["Şahin", "sahin"],
    ["ÇÖĞÜŞ", "cogus"],
    ["Işıl İĞDE", "isil igde"],
    ["S\u0327ahin", "sahin"],
    ["Café", "cafe"],
  ])("gives %s the key %s", (value, key) => {
    expect(searchKey(value)).toBe(key);
    expect(findsText(`x ${value} y`, key)).toBe(true);
    expect(findsText(`x ${key} y`, value)).toBe(true);
  });

  it("leaves equality accent sensitive", () => {
    expect(findsText("Şahin", "Sahin")).toBe(true);
    expect(sameText("Şahin", "Sahin")).toBe(false);
    expect(containsText("Şahin", "Sahin")).toBe(false);
  });

  it("matches at the beginning of a word only", () => {
    const key = searchKey("Ahmet Yılmaz <info@mail.com> +90 555");
    for (const term of ["ahm", "yil", "mail.com", "info@", "+90", "555"])
      expect(hasWordStart(key, term)).toBe(true);
    for (const term of ["hmet", "ilmaz", "nfo", "55 ", "lmaz"])
      expect(hasWordStart(key, term)).toBe(false);
    // A later word start counts even after a hit inside a word.
    expect(hasWordStart("banana ana", "ana")).toBe(true);
  });

  it("splits typed text into words without the punctuation around them", () => {
    expect(searchTerms("  Yılmaz,  (Ahmet) yilmaz ")).toEqual(["yilmaz", "ahmet"]);
    expect(searchTerms(",,,")).toEqual([",,,"]);
  });

  it("strips periods at word edges and keeps periods inside a term", () => {
    expect(searchTerms("san. .san .example.test.")).toEqual(["san", "example.test"]);
    expect(searchTerms("...")).toEqual(["..."]);
  });
});

describe("decodeTextFile", () => {
  it("reads UTF-8, and Windows-1254 when the bytes are not UTF-8", () => {
    expect(decodeTextFile(new TextEncoder().encode("Şahin €"))).toBe("Şahin €");
    expect(decodeTextFile(new Uint8Array([0xde, 0x61, 0x68, 0x69, 0x6e, 0x20, 0x80]))).toBe(
      "Şahin €",
    );
  });

  it("keeps UTF-8 when the beginning of a file ends inside a character", () => {
    const bytes = new TextEncoder().encode("ığ").subarray(0, 3);
    expect(decodeTextFile(bytes, { cut: true })).toBe("ı");
  });
});
