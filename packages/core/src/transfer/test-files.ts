import { deflateRawSync } from "node:zlib";
import { zip } from "./xlsx";

/** The same archive with its parts deflated, as spreadsheet programs write them. */
export function packed(files: readonly { name: string; text: string | Buffer }[]): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const data = deflateRawSync(file.text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    // What the archive claims to unpack to is not to be relied on.
    entry.writeUInt32LE(1, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    directory.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

export interface TestSheet {
  name: string;
  /** The rows of the sheet as markup. */
  rows: string;
  state?: string;
  /** An address outside the file instead of a part. */
  external?: string;
}

/** Cell styles of the test workbook, by position. */
export const STYLES = {
  plain: 0,
  date: 1,
  datetime: 2,
  percent: 3,
  time: 4,
  turkishDate: 5,
  money: 6,
};

export function workbookParts(
  sheets: readonly TestSheet[],
  options: { shared?: readonly string[]; date1904?: boolean } = {},
) {
  const relations = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return [
    {
      name: "_rels/.rels",
      text: `<Relationships><Relationship Id="r1" Type="${relations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text: `<?xml version="1.0"?><workbook ${main} xmlns:r="${relations}"><workbookPr${options.date1904 ? ' date1904="1"' : ""}/><sheets>${sheets
        .map(
          (sheet, index) =>
            `<sheet name="${sheet.name}" sheetId="${index + 1}"${sheet.state ? ` state="${sheet.state}"` : ""} r:id="s${index}"/>`,
        )
        .join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `<Relationships>${sheets
        .map((sheet, index) =>
          sheet.external
            ? `<Relationship Id="s${index}" Type="${relations}/worksheet" Target="${sheet.external}" TargetMode="External"/>`
            : `<Relationship Id="s${index}" Type="${relations}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
        )
        .join(
          "",
        )}<Relationship Id="st" Type="${relations}/styles" Target="/xl/styles.xml"/><Relationship Id="ss" Type="${relations}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    },
    {
      name: "xl/styles.xml",
      text: `<styleSheet ${main}><numFmts><numFmt numFmtId="164" formatCode="[$-41F]d\\ mmmm\\ yyyy;@"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;day&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/><xf numFmtId="10"/><xf numFmtId="20"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
    },
    {
      name: "xl/sharedStrings.xml",
      text: `<sst ${main}>${(options.shared ?? []).map((text) => `<si>${text}</si>`).join("")}</sst>`,
    },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      text: `<worksheet ${main}><sheetData>${sheet.rows}</sheetData></worksheet>`,
    })),
  ];
}

export const workbook = (...args: Parameters<typeof workbookParts>) =>
  packed(workbookParts(...args));
export const storedWorkbook = (...args: Parameters<typeof workbookParts>) =>
  zip(workbookParts(...args));

/** A row of texts, as markup. */
export const textRow = (line: number, ...texts: string[]) =>
  `<row r="${line}">${texts
    .map(
      (text, index) =>
        `<c r="${String.fromCharCode(65 + index)}${line}" t="inlineStr"><is><t>${text}</t></is></c>`,
    )
    .join("")}</row>`;
