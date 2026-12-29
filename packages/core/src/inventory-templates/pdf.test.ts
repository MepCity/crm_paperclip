import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { formatCurrency } from "../format";
import { mergeHtml, mergeToken, usedMergeFields } from "../mail/merge";
import { cleanTemplateHtml, readHtml, tableRows } from "./html";
import { DEFAULT_PAGE, fieldsOf, templateDefinitionSchema } from "./model";
import { isPrintableImage, writePdf } from "./pdf";
import { hexColor } from "./pdf-html";
import { PAGE_COUNT, PAGE_NUMBER, type PrintBlock, type PrintDocument } from "./print";
import { standardDefinition } from "./ready";
import { testPng } from "./testing";

const look = { align: "left", background: "", space: "none" } as const;
const text = (html: string): PrintBlock => ({ ...look, type: "text", html });
const print = (part: Partial<PrintDocument>): PrintDocument => ({
  title: "Teklif",
  language: "tr",
  page: DEFAULT_PAGE,
  header: [],
  body: [],
  footer: [],
  headerOn: "all",
  footerOn: "all",
  ...part,
});

type Written = { text: string; font: string };
/** What every page says and with which font: embedded subsets have a map of glyphs of their own. */
async function writing(document: PrintDocument, images = new Map()): Promise<Written[][]> {
  const file = (await writePdf(document, images)).toString("latin1");
  const objects = new Map(
    [...file.matchAll(/(\d+) 0 obj\n([\s\S]*?)endobj/g)].map(([, id, body]) => [id, body ?? ""]),
  );
  const stream = (id: string | undefined) => {
    const [, bytes] = /stream\n([\s\S]*?)\nendstream/.exec(objects.get(id) ?? "") ?? [];
    return bytes ? inflateSync(Buffer.from(bytes, "latin1")).toString("latin1") : "";
  };
  const maps = new Map<string, string[]>();
  const fonts = new Map<string, string>();
  for (const body of objects.values()) {
    for (const [, name = "", font] of body.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      const [, map] = /\/ToUnicode (\d+)/.exec(objects.get(font) ?? "") ?? [];
      const glyphs: string[] = [];
      for (const [, list = ""] of stream(map).matchAll(/\[([^\]]*)\]/g))
        for (const [, hex = ""] of list.matchAll(/<([0-9a-f ]*)>/gi))
          glyphs.push(Buffer.from(hex.replaceAll(" ", ""), "hex").swap16().toString("utf16le"));
      maps.set(name, glyphs);
      fonts.set(name, /\/BaseFont \/(\S+)/.exec(objects.get(font) ?? "")?.[1] ?? "");
    }
  }
  return [...objects.values()]
    .filter((body) => /\/Type \/Page\n/.test(body))
    .map((body) => {
      let font: string[] = [];
      const out: Written[] = [];
      const content = stream(/\/Contents (\d+)/.exec(body)?.[1]);
      for (const [, name, codes] of content.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
        if (name) {
          font = maps.get(name) ?? [];
          out.push({ text: "", font: fonts.get(name) ?? "" });
        }
        const run = out.at(-1) ?? { text: "" };
        for (const [, hex = ""] of (codes ?? "").matchAll(/<([0-9a-f]+)>/g))
          for (let at = 0; at < hex.length; at += 4)
            run.text += font[Number.parseInt(hex.slice(at, at + 4), 16)] ?? "";
      }
      return out;
    });
}
const pages = async (...input: Parameters<typeof writing>): Promise<string[]> =>
  (await writing(...input)).map((page) => page.map(({ text }) => text).join(""));

describe("the PDF of a template", () => {
  it("bolds just the product name and carries the whole description across pages", async () => {
    const format = { locale: "tr-TR", timeZone: "UTC", amountFormat: "symbolAfter" } as const;
    const amount = formatCurrency(46250.5, "TRY", { ...format, currencySymbols: { TRY: "TL" } });
    const word = "W".repeat(200);
    const note = `İlk satır\n${word}\n${"Ayrıntı ".repeat(221)}Ek açıklama Son satır`;
    expect(note).toHaveLength(2000);
    const document = print({
      page: { ...DEFAULT_PAGE, paper: "A5", textSize: 18 },
      body: [
        {
          ...look,
          type: "products",
          columns: [
            { title: "Ürün", align: "left", width: 1 },
            { title: "Tutar", align: "right", width: 1 },
          ],
          rows: [
            [{ text: "Parça", bold: true, note }, { text: amount }],
            [{ text: "Sonraki ürün" }, { text: "0 TL" }],
          ],
          headBackground: "",
          headColor: "",
          borders: "grid",
          stripes: false,
        },
      ],
    });
    const all = await pages(document);
    expect(all.length).toBeGreaterThan(1);
    for (const page of all) expect(page).toContain("ÜrünTutar");
    expect(all[0]).toContain(amount);
    expect(all[0]).toContain("Parçaİlk satır");
    expect(all.at(-1)).toContain("Son satırSonraki ürün0 TL");
    expect(all.map((page) => page.replace("ÜrünTutar", "")).join("")).toContain(word);
    expect(all.join("").match(/Ayrıntı/g)).toHaveLength(221);
    const runs = (await writing(document)).flat();
    const fontsOf = (part: string) =>
      new Set(runs.filter(({ text }) => text.includes(part)).map(({ font }) => font));
    const [bold] = fontsOf("Parça");
    expect(fontsOf("Parça").size).toBe(1);
    expect(bold).toMatch(/bold|medium/i);
    for (const plain of ["İlk", "Ayrıntı", "Sonraki"]) {
      expect(fontsOf(plain).size).toBe(1);
      expect(fontsOf(plain)).not.toContain(bold);
    }
  });

  it.each(["all", "first"] as const)("counts all pages in a header on %s", async (headerOn) => {
    const all = await pages(
      print({
        headerOn,
        header: [{ ...look, type: "text", html: `<p>${PAGE_NUMBER}/${PAGE_COUNT}.</p>` }],
        body: [text("<p>Satır</p>".repeat(700))],
      }),
    );
    expect(all.length).toBeGreaterThan(9);
    all.forEach((page, at) => {
      if (headerOn === "all" || at === 0) expect(page).toContain(`${at + 1}/${all.length}.`);
      else expect(page).not.toContain("/");
    });
  });

  it("writes Turkish letters and signs of currencies", async () => {
    const [page] = await pages(print({ body: [text("<p>İğdiş ŞÇÖÜ ışık ₺1.250,50 €</p>")] }));
    expect(page).toBe("İğdiş ŞÇÖÜ ışık ₺1.250,50 €");
  });

  it("breaks a long name of shortened words inside its cell", async () => {
    const name = "AAAAAA.BBBBBB.CCCCCC.DDDDDD.EEEEEE.FFFFFF.GGGGGG.HHHHHH";
    const cell = '<td width="100">';
    const written = await writePdf(
      print({ body: [text(`<table><tr>${cell}${name}</td>${cell}x</td></tr></table>`)] }),
      new Map(),
    );
    const streams = written.toString("latin1").matchAll(/stream\n([\s\S]*?)\nendstream/g);
    const drawn = [...streams].map(([, bytes = ""]) => {
      try {
        return inflateSync(Buffer.from(bytes, "latin1")).toString("latin1");
      } catch {
        return "";
      }
    });
    const lines = drawn.join("").match(/ Tm\n/g) ?? [];
    expect(lines.length).toBeGreaterThan(3);
  });

  it("repeats the head of a long product table and numbers the pages", async () => {
    const all = await pages(
      print({
        header: [{ ...look, type: "text", html: "<p>Üst</p>" }],
        footer: [{ ...look, type: "text", html: `<p>${PAGE_NUMBER}/${PAGE_COUNT}</p>` }],
        body: [
          {
            ...look,
            type: "products",
            columns: [
              { title: "Ürün", align: "left", width: 3 },
              { title: "Miktar", align: "right", width: 1 },
            ],
            rows: Array.from({ length: 90 }, (_, at) => [
              { text: `Kalem-${at + 1};`, note: "not" },
              { text: "1" },
            ]),
            headBackground: "#eee",
            headColor: "",
            borders: "grid",
            stripes: true,
          },
        ],
      }),
    );
    expect(all.length).toBeGreaterThan(2);
    for (const [at, page] of all.entries()) {
      expect(page).toContain("Üst");
      expect(page).toContain("ÜrünMiktar");
      expect(page).toContain(`${at + 1}/${all.length}`);
    }
    const shown = all.join("");
    for (let line = 1; line <= 90; line += 1) expect(shown).toContain(`Kalem-${line};`);
  });

  it("keeps a row of an HTML table on one page, unless it is long", async () => {
    const row = (at: number, more: string) =>
      `<tr><td>Kalem-${at}<br>orta<br>son-${at};${more}</td><td>1</td></tr>`;
    const table = (more = "") =>
      pages(
        print({
          body: [
            {
              ...look,
              type: "text",
              html: `<table>${Array.from({ length: 60 }, (_, at) => row(at, more)).join("")}</table>`,
            },
          ],
        }),
      );
    const all = await table();
    expect(all.length).toBeGreaterThan(1);
    for (let at = 0; at < 60; at += 1) {
      const page = all.find((text) => text.includes(`Kalem-${at}orta`));
      expect(page).toContain(`son-${at};`);
    }
    expect((await table(" uzun".repeat(1500))).length).toBeGreaterThan(60);
  });

  it("shows the header on the first page only and the footer on the last only when asked", async () => {
    const all = await pages(
      print({
        header: [{ ...look, type: "text", html: "<p>Üst</p>" }],
        footer: [{ ...look, type: "text", html: "<p>Alt</p>" }],
        headerOn: "first",
        footerOn: "last",
        body: [text("<p>bir</p>"), { ...look, type: "pageBreak" }, text("<p>iki</p>")],
      }),
    );
    expect(all).toEqual(["Üstbir", "ikiAlt"]);
  });

  it("writes every kind of block, tables with joined cells, and an empty document", async () => {
    const [page] = await pages(
      print({
        body: [
          text(
            '<h2>B</h2><ul><li>x<ol><li>y</li></ol></li></ul><blockquote>q</blockquote><hr><table border="1"><thead><tr><th colspan="2">H</th></tr></thead><tbody><tr><td rowspan="2">1</td><td>2</td></tr><tr><td style="background-color:#ffcc00">3</td></tr></tbody></table>',
          ),
          { ...look, type: "image", source: "logo", alt: "", width: 50 },
          { ...look, type: "image", source: "gone", alt: "", width: 50 },
          { ...look, type: "line", color: "#ccc", thickness: 2 },
          { ...look, type: "spacer", height: 20 },
          { ...look, type: "field", label: "Ad", above: true, value: "Acme" },
          { ...look, type: "address", title: "Adres", lines: [], empty: "yok" },
          {
            ...look,
            type: "table",
            header: true,
            borders: true,
            rows: [
              ["a", "b"],
              ["", "<b>c</b>"],
            ],
          },
          {
            ...look,
            align: "right",
            background: "#eef",
            type: "totals",
            width: 200,
            rows: [{ label: "Toplam", value: "5", strong: true }],
          },
          { ...look, type: "signature", title: "İmza", width: 200 },
          {
            ...look,
            type: "columns",
            columns: [[text("<p>sol</p>")], [text("<p>sağ</p>")]],
          } as PrintBlock,
        ],
      }),
      new Map([["logo", { bytes: testPng(), mediaType: "image/png" }]]),
    );
    for (const part of [
      "B",
      "x",
      "y",
      "q",
      "H",
      "123",
      "AdAcme",
      "Adresyok",
      "c",
      "Toplam5",
      "İmza",
      "solsağ",
    ])
      expect(page).toContain(part);
    expect(await pages(print({}))).toHaveLength(1);
  });

  it("knows an image it can show", async () => {
    expect(await isPrintableImage(testPng(), "image/png")).toBe(true);
    expect(await isPrintableImage(testPng(60_000, 60_000), "image/png")).toBe(false);
    expect(await isPrintableImage(new Uint8Array(40), "image/jpeg")).toBe(false);
  });
});

describe("the HTML of a template", () => {
  it("keeps no script, no address to load from, no image and no font", () => {
    expect(
      cleanTemplateHtml(
        '<p style="font-family: Arial; color: red">a</p><img src="http://169.254.169.254/x"><img src="cid:0190a000-0000-7000-8000-000000000001"><script>x()</script><table background="http://a.b/c"><tr><td style="background-image:url(http://a.b/c)">b</td></tr></table>',
      ),
    ).not.toMatch(/http|img|cid|script|font-family|url/);
  });

  it("finds the innermost rows and reads a tree", () => {
    const html = cleanTemplateHtml(
      "<table><tr><td><table><tr><td>a</td></tr></table></td></tr><tr><td>b</td></tr></table>",
    );
    expect(tableRows(html)).toEqual(["<tr><td>a</td></tr>", "<tr><td>b</td></tr>"]);
    expect(readHtml("<p>a &amp; <b>b</b><br>c</p>")).toMatchObject([
      { tag: "p", children: ["a & ", { tag: "b", children: ["b"] }, { tag: "br" }, "c"] },
    ]);
  });

  it("reads colours", () => {
    expect(["#abc", "rgb(255, 0, 10)", "red", "rgba(0,0,0,0)", "nope"].map(hexColor)).toEqual([
      "#aabbcc",
      "#ff000a",
      "#ff0000",
      undefined,
      undefined,
    ]);
  });
});

describe("a template", () => {
  const html = (row: string) => ({
    kind: "html",
    page: DEFAULT_PAGE,
    numbers: true,
    html: `<table><tr><td>${row}</td></tr></table>`,
  });
  it("reads date-only tokens in documents while older email readers leave them alone", () => {
    const date = mergeToken("Quotes", "Created_Time:date");
    const time = mergeToken("Quotes", "Created_Time");
    const text = `<p>${date}|${time}</p>`;
    const value = (_source: string, name: string) => name;
    expect(mergeHtml(text, value)).toBe(`<p>${date}|Created_Time</p>`);
    expect([...usedMergeFields(text)]).toEqual(["Quotes.Created_Time"]);
    expect([...fieldsOf(templateDefinitionSchema.parse(html(text)))]).toEqual([
      "Quotes.Created_Time:date",
      "Quotes.Created_Time",
    ]);
    expect(mergeHtml(text, value, "document")).toBe("<p>Created_Time:date|Created_Time</p>");
  });

  it("names its fields and is valid in the ready form", () => {
    for (const module of ["Quotes", "Sales_Orders", "Purchase_Orders", "Invoices"] as const) {
      const definition = standardDefinition(module);
      expect(templateDefinitionSchema.parse(definition)).toEqual(definition);
    }
    expect([...fieldsOf(standardDefinition("Quotes"))]).toEqual([
      "Organization.Name",
      "Quotes.Subject",
      "Document.Title",
      "Quotes.Valid_Till",
      "Quotes.Account_Name",
      "Quotes.Contact_Name",
      "Quotes.Terms_and_Conditions",
    ]);
  });
  it("needs the name of the product in the repeated row", () => {
    expect(
      templateDefinitionSchema.safeParse(html(mergeToken("Products", "Quantity"))).success,
    ).toBe(false);
    expect(
      templateDefinitionSchema.safeParse(html(mergeToken("Products", "Product_Name"))).success,
    ).toBe(true);
  });
  it("has no page break or product table in the header", () => {
    const definition = standardDefinition("Quotes");
    const products = definition.body.filter((block) => block.type === "products");
    expect(
      templateDefinitionSchema.safeParse({ ...definition, body: [], header: products }).success,
    ).toBe(false);
  });
});
