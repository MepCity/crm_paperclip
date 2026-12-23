import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { zip } from "../transfer/xlsx";
import { readTranslationArchive } from "./archive";
import { planTranslations, readTranslationFile, writeTranslationFile } from "./file";
import { arrangeTranslations, keyParts, type NameCatalogue, nameKey } from "./model";

const bytes = (text: string) => new TextEncoder().encode(text);
const status = (value: string) => nameKey("PicklistValues", "Leads", "Lead_Status", value);
const catalogue: NameCatalogue = {
  names: [
    { key: nameKey("Modules", "Leads", "plural"), source: "Leads", ready: "Müşteri Adayları" },
    { key: nameKey("Fields", "Leads", "Colour"), source: "Colour" },
    { key: status("New"), source: "New" },
    { key: status("a.b=c\\d"), source: "Two\nlines \\ one" },
  ],
  gone: (key) => key === "Fields.Leads.Old",
};
const refused = (work: () => unknown): string[] => {
  try {
    work();
  } catch (error) {
    if (error instanceof ValidationError) return error.fieldErrors.file ?? [];
    throw error;
  }
  throw new Error("Nothing was refused");
};

describe("translation files", () => {
  it("escapes what a key or a text cannot hold", () => {
    expect(status("a.b=c\\d")).toBe("PicklistValues.Leads.Lead_Status.a\\.b\\=c\\\\d");
    expect(keyParts(status("a.b=c\\d\ne"))).toEqual([
      "PicklistValues",
      "Leads",
      "Lead_Status",
      "a.b=c\\d\ne",
    ]);
  });

  it("changes nothing when an export comes back as it was", () => {
    const stored = { [status("New")]: ["New", "Yeni = taze"] as const };
    for (const scope of ["both", "translated", "untranslated"] as const) {
      const file = readTranslationFile(bytes(writeTranslationFile("tr", scope, catalogue, stored)));
      expect(file.lines).toHaveLength({ both: 4, translated: 2, untranslated: 2 }[scope]);
      const plan = planTranslations(file, catalogue, stored);
      expect(plan).toMatchObject({ changes: {}, unchanged: file.lines.length });
    }
  });

  it("lists a renamed name as untranslated again", () => {
    const stored = { "Fields.Leads.Colour": ["Shade", "Ton"] as const };
    expect(writeTranslationFile("tr", "untranslated", catalogue, stored)).toContain(
      "Fields.Leads.Colour=Colour",
    );
  });

  it("adds, updates and removes, and skips the field that was deleted", () => {
    const stored = { [status("New")]: ["New", "Yeni"] as const };
    const read = (text: string) =>
      planTranslations(readTranslationFile(bytes(`Language=tr\n${text}`)), catalogue, stored);
    expect(
      read(`# note\n\nFields.Leads.Colour=Renk\n${status("New")}=Taze\nFields.Leads.Old=Eski`),
    ).toEqual({
      changes: {
        "Fields.Leads.Colour": [null, ["Colour", "Renk"]],
        [status("New")]: [
          ["New", "Yeni"],
          ["New", "Taze"],
        ],
      },
      added: 1,
      updated: 1,
      removed: 0,
      unchanged: 0,
      gone: ["Fields.Leads.Old"],
    });
    expect(read(`${status("New")}=`)).toMatchObject({ removed: 1 });
    expect(read("Fields.Leads.Colour=")).toMatchObject({ changes: {}, unchanged: 1 });
  });

  it("names every wrong line", () => {
    expect(
      refused(() =>
        readTranslationFile(
          bytes(`Language=tr\nno separator\nA=1\nA=2\nB=${"x".repeat(256)}\nC=a\u0001`),
        ),
      ).map((text) => text.split(":")[0]),
    ).toEqual(["Line 2", "Line 4", "Line 5", "Line 6"]);
    const file = readTranslationFile(bytes("Language=tr\nFields.Leads.Colour=Renk\n__proto__=x"));
    expect(refused(() => planTranslations(file, catalogue, {}))).toEqual([
      "Line 3: there is no such name here: __proto__",
    ]);
  });

  it.each([
    ["a table", "Name,Phone\nAda,1"],
    ["another language", "Language=de\nA=b"],
    ["no language", "Fields.Leads.Colour=Renk"],
  ])("refuses %s", (_, text) => {
    expect(refused(() => readTranslationFile(bytes(text)))[0]).toMatch(/^Line 1:/);
  });

  it("refuses a picture, letters of another encoding, an empty and a huge file", () => {
    expect(refused(() => readTranslationFile(Uint8Array.of(0x89, 0x50, 0x4e, 0x47)))).toHaveLength(
      1,
    );
    expect(
      refused(() =>
        readTranslationFile(Uint8Array.of(...bytes("Language=tr\nA="), 0xfe, ...bytes("ey"))),
      ),
    ).toEqual(["Line 2: the letters cannot be read. Save the file as UTF-8."]);
    expect(() => readTranslationFile(bytes("\n\n"))).toThrow("empty");
    expect(() => readTranslationFile(new Uint8Array(20_000_001))).toThrow("too large");
  });

  it("reads the UTF-16 files some editors write", () => {
    const text = "\ufeffLanguage=tr\r\nFields.Leads.Colour=Şık\r\n";
    const file = readTranslationFile(new Uint8Array(Buffer.from(text, "utf16le")));
    expect(file.lines).toEqual([{ line: 2, key: "Fields.Leads.Colour", text: "Şık" }]);
  });

  it("reads back the archive it writes", () => {
    const files = readTranslationArchive(
      zip([
        { name: "translations_en.txt", text: "Language=en" },
        { name: "translations_tr.txt", text: "Language=tr" },
      ]),
    );
    expect(files.map((file) => [file.name, new TextDecoder().decode(file.bytes)])).toEqual([
      ["translations_en.txt", "Language=en"],
      ["translations_tr.txt", "Language=tr"],
    ]);
  });

  it("refuses a damaged archive and one that unpacks to too much", () => {
    expect(() => readTranslationArchive(bytes("PK"))).toThrow("cannot be read");
    expect(() => readTranslationArchive(new Uint8Array(500))).toThrow("cannot be read");
    const packed = deflateRawSync(Buffer.alloc(30_000_000));
    const name = Buffer.from("a.txt");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    // The archive claims to hold ten bytes.
    entry.writeUInt32LE(10, 24);
    entry.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + name.length + packed.length, 16);
    expect(() =>
      readTranslationArchive(Buffer.concat([local, name, packed, entry, name, end])),
    ).toThrow("too large");
  });

  it("arranges names by what they belong to, odd ones included", () => {
    const names = arrangeTranslations({
      [status("New")]: ["New", "Yeni"],
      [status("__proto__")]: ["Odd", "Tuhaf"],
      "RelatedLists.open_deals": ["Open Deals", "Açık"],
    });
    expect(Object.keys(names?.picklists.Leads?.Lead_Status ?? {})).toEqual(["New", "__proto__"]);
    expect(names?.relatedLists.open_deals).toEqual(["Open Deals", "Açık"]);
    expect(({} as Record<string, unknown>).Odd).toBeUndefined();
    expect(arrangeTranslations({})).toBeNull();
  });
});
