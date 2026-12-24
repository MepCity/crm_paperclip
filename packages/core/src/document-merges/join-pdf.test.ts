import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE } from "../inventory-templates/model";
import { writePdf } from "../inventory-templates/pdf";
import type { PrintBlock, PrintDocument } from "../inventory-templates/print";
import { testPng } from "../inventory-templates/testing";
import { PdfJoiner } from "./join-pdf";

const look = { align: "left", background: "", space: "none" } as const;
const letter = (body: PrintBlock[], footer = "<p>${Page.Number} / ${Page.Count}</p>") =>
  ({
    title: "Mektup",
    language: "tr",
    page: DEFAULT_PAGE,
    header: [],
    body,
    footer: [{ ...look, type: "text", html: footer }],
    headerOn: "all",
    footerOn: "all",
  }) satisfies PrintDocument;
const text = (html: string): PrintBlock => ({ ...look, type: "text", html });
const picture: PrintBlock = { ...look, type: "image", source: "logo", alt: "", width: 100 };
const images = new Map([["logo", { bytes: testPng(300, 300), mediaType: "image/png" }]]);

async function join(files: readonly Buffer[]) {
  const parts: Buffer[] = [];
  const joiner = new PdfJoiner(async (bytes) => {
    parts.push(bytes);
  });
  for (const file of files) await joiner.add(file);
  await joiner.finish({ title: "Şğ (1)", language: "tr" });
  return { bytes: Buffer.concat(parts), joiner };
}

describe("PdfJoiner", () => {
  it("writes the pages of every file, and a picture of all of them once", async () => {
    const one = await writePdf(letter([picture, text("<p>Sayın İğdır (5 0 R)</p>")]), images);
    const two = await writePdf(
      letter([
        picture,
        text('<p>Öz <a href="https://example.com/a(1)">bağlantı</a></p>'),
        { ...look, type: "pageBreak" },
        text("<p>İki</p>"),
      ]),
      images,
    );
    const { bytes, joiner } = await join([one, two, one]);
    if (process.env.JOINED_PDF) writeFileSync(process.env.JOINED_PDF, bytes);
    const file = bytes.toString("latin1");
    expect(joiner.pageCount).toBe(4);
    expect(joiner.bytes).toBe(bytes.length);
    expect(file.match(/\/Type \/Page\n/g)).toHaveLength(4);
    expect(file.match(/\/Subtype \/Image/g)).toHaveLength(1);
    expect(file).toContain("https://example.com/a\\(1\\)");
    // Each place of the table is the start of the object it stands for, and nothing is missing.
    const table = file.slice(Number(/startxref\n(\d+)/.exec(file)?.[1]));
    const places = [...table.matchAll(/(\d{10}) 00000 n/g)].map(([, at]) => Number(at));
    for (const [index, at] of places.entries())
      expect(file.slice(at, at + 12)).toMatch(new RegExp(`^${index + 1} 0 obj\n`));
    for (const [, id] of file.matchAll(/ (\d+) 0 R/g))
      expect(Number(id)).toBeLessThanOrEqual(places.length);
    // What was joined can be joined again.
    expect((await join([bytes])).joiner.pageCount).toBe(4);
  });

  it("refuses what is no such file", async () => {
    await expect(join([Buffer.from("%PDF-1.7 nothing")])).rejects.toThrow("cannot be joined");
    await expect(join([])).rejects.toThrow("needs a page");
  });
});
