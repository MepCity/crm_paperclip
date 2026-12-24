import { expect, it } from "vitest";
import { pdfOfJpeg } from "./component-picture";

it("writes a document whose table of contents points at its objects", async () => {
  // Bytes over 127 must not shift the addresses.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 200, 201, 0xff, 0xd9]);
  const blob = pdfOfJpeg(jpeg, { width: 800, height: 400 });
  expect(blob.type).toBe("application/pdf");
  const bytes = Buffer.from(await blob.arrayBuffer());
  const text = bytes.toString("latin1");
  expect(text.startsWith("%PDF-1.4\n")).toBe(true);
  expect(text).toContain("/MediaBox [0 0 300.00 150.00]");
  const table = Number(/startxref\n(\d+)/.exec(text)?.[1]);
  expect(text.slice(table, table + 4)).toBe("xref");
  const starts = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map(([, at]) =>
    Number(at),
  );
  expect(starts).toHaveLength(5);
  starts.forEach((at, index) => {
    expect(text.slice(at).startsWith(`${index + 1} 0 obj\n`)).toBe(true);
  });
  expect(bytes.includes(jpeg)).toBe(true);
});
