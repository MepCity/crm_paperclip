import { describe, expect, it } from "vitest";
import { packWidgetText, readWidgetArchive, widgetPath } from "./archive";
import { CLIENT_CODE_LIMITS, widgetInputSchema } from "./model";
import { readWidgetKey, widgetKey } from "./widgets";
import { type ZipEntry, zipOf } from "./zip-fixture";

const reason = (...entries: ZipEntry[]) => {
  try {
    readWidgetArchive(zipOf(...entries));
  } catch (error) {
    return (error as Error).message;
  }
  return "read";
};

describe("the archive of a widget", () => {
  it("reads files and leaves out what systems add", () => {
    const files = readWidgetArchive(
      zipOf(
        { name: "app/", mode: 0o040755 },
        { name: "app/index.html", body: "<p>Merhaba</p>" },
        { name: "app/ölçü.css", body: "p{}", stored: true },
        { name: "__MACOSX/app/._index.html", body: "x" },
        { name: ".DS_Store", body: "x" },
      ),
    );
    expect(files.map(({ path }) => path)).toEqual(["app/index.html", "app/ölçü.css"]);
    expect(Buffer.from(files[0]?.bytes ?? []).toString()).toBe("<p>Merhaba</p>");
  });

  it("packages authored text for the ordinary archive reader", () => {
    const authored = [
      { path: "index.html", content: "<p>Merhaba</p>" },
      { path: "design/ölçü.css", content: "p{color:blue}" },
    ] as const;
    const archive = packWidgetText([
      ...authored,
      { path: "app.js", content: "log('Ready');".repeat(100) },
    ]);
    const unpacked = readWidgetArchive(archive);
    expect(archive.byteLength).toBeLessThan(1000);
    expect(Buffer.from(unpacked.pop()?.bytes ?? []).toString()).toBe("log('Ready');".repeat(100));
    expect(
      unpacked.map(({ path, bytes }) => ({ path, content: Buffer.from(bytes).toString() })),
    ).toEqual(authored);
    expect(() => packWidgetText([{ path: "../index.html", content: "" }])).toThrow(/not allowed/);
    expect(() => readWidgetArchive(packWidgetText([{ path: "run.sh", content: "" }]))).toThrow(
      /type/,
    );
    expect(() =>
      readWidgetArchive(packWidgetText([authored[0], { path: "INDEX.HTML", content: "" }])),
    ).toThrow(/same name/);
  });

  it.each([
    "../index.html",
    "app/../../index.html",
    "/etc/index.html",
    "C:/index.html",
    "app\\..\\index.html",
    "./index.html",
    "app//index.html",
    "app/%2e%2e/index.html",
    "app/index.html\0.png",
    "app/.. /index.html",
  ])("refuses the name %j", (name) => {
    expect(reason({ name })).toBe(`A file name in the archive is not allowed: ${name}`);
  });

  it("refuses links, special files, encryption, doubles and other types", () => {
    expect(reason({ name: "a.html", body: "/etc/passwd", mode: 0o120777 })).toContain("link");
    expect(reason({ name: "a.html", mode: 0o060644 })).toContain("special");
    expect(reason({ name: "a.html", flags: 1 })).toContain("encrypted");
    expect(reason({ name: "a.html" }, { name: "A.HTML" })).toContain("same name");
    for (const name of ["run.sh", "page.php", "noending", "a.html.exe", "inner.zip"])
      expect(reason({ name })).toContain("type");
    expect(reason()).toContain("not a zip");
  });

  it("counts what is really unpacked, over all files", () => {
    const zeros = new Uint8Array(CLIENT_CODE_LIMITS.widgetBytes / 2 + 1);
    expect(reason({ name: "a.txt", body: zeros })).toBe("read");
    expect(reason({ name: "a.txt", body: zeros }, { name: "b.txt", body: zeros })).toContain(
      "unpacked",
    );
    const many = Array.from({ length: 501 }, (_, index) => ({ name: `${index}.txt` }));
    expect(reason(...many)).toContain("at most 500 files");
  });

  it("refuses damaged archives", () => {
    const whole = zipOf({ name: "a.html", body: "text".repeat(50) });
    for (const damaged of [
      new Uint8Array(),
      new TextEncoder().encode("not a zip archive at all, but long enough"),
      whole.subarray(10),
      Uint8Array.from(whole).fill(255, 36, 44),
    ])
      expect(() => readWidgetArchive(damaged)).toThrow(/zip archive/);
  });

  it("knows a plain path", () => {
    expect(widgetPath("a/b.html")).toBe("a/b.html");
    expect(widgetPath("..")).toBeNull();
  });
});

describe("the key of widget files", () => {
  const named = { session: "s", org: "o", widget: "w", version: 2 };
  it("is good for an hour and only as it was signed", () => {
    const key = widgetKey(named, 1000);
    expect(readWidgetKey(key, 2000)).toMatchObject(named);
    expect(readWidgetKey(key, 1000 + 3_600_000)).toBeNull();
    const [body = "", signature] = key.split(".");
    const other = Buffer.from(
      JSON.stringify({ ...named, org: "x", until: Number.MAX_SAFE_INTEGER }),
    ).toString("base64url");
    for (const forged of [`${other}.${signature}`, body, `${body}.`, `${key}.x`, "", "."])
      expect(readWidgetKey(forged, 2000)).toBeNull();
  });
});

describe("what a widget may be", () => {
  const input = {
    name: "Map",
    description: "",
    type: "web_tab",
    module: null,
    hosting: "internal",
    page: "index.html",
  };
  const accepts = (change: object) => widgetInputSchema.safeParse({ ...input, ...change }).success;
  it("needs a module exactly on record pages", () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ type: "button" })).toBe(false);
    expect(accepts({ type: "button", module: "Leads" })).toBe(true);
    expect(accepts({ module: "Leads" })).toBe(false);
    for (const type of ["wizard", "blueprint"]) {
      expect(accepts({ type })).toBe(true);
      expect(accepts({ type, module: "Leads" })).toBe(false);
    }
  });
  it("takes only plain addresses", () => {
    const outside = (page: string) => accepts({ hosting: "external", page });
    expect(outside("https://site.test/a?b=1")).toBe(true);
    for (const page of ["javascript:alert(1)", "data:text/html,x", "/crm", "https://a:b@site.test"])
      expect(outside(page)).toBe(false);
    expect(accepts({ hosts: ["https://api.site.test", "https://*.site.test:8443"] })).toBe(true);
    for (const host of [
      "*",
      "https:",
      "https://*",
      "https://*.com/",
      "http://site.test",
      "data:",
      "'self'",
      "https://a.test; script-src *",
      "https://a.test https://b.test",
      "https://a.test/path",
    ])
      expect([host, accepts({ hosts: [host] })]).toEqual([host, false]);
  });
});
