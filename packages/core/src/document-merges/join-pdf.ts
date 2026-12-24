import { createHash } from "node:crypto";

/**
 * Joins PDF files into one, page after page, while they are made: each file is written on as soon
 * as it is there, so a merge of many records holds one document at a time. It reads the files our
 * own writer makes (classic cross-reference table, no encryption, no object streams) and refuses
 * others. Pictures and fonts that are the same in several files are written once.
 */
export class PdfJoiner {
  private offset = 0;
  /** Place of every object in the file; the first two are the catalogue and the page tree. */
  private readonly places: number[] = [0, 0];
  private readonly pages: number[] = [];
  private readonly known = new Map<string, number>();

  constructor(private readonly write: (bytes: Buffer) => Promise<void>) {}

  get bytes(): number {
    return this.offset;
  }
  get pageCount(): number {
    return this.pages.length;
  }

  private async put(...parts: readonly (string | Buffer)[]): Promise<void> {
    const bytes = Buffer.concat(
      parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part)),
    );
    await this.write(bytes);
    this.offset += bytes.length;
  }
  private async object(id: number, body: string, stream?: Buffer): Promise<void> {
    this.places[id - 1] = this.offset;
    await this.put(
      `${id} 0 obj\n${body}`,
      ...(stream ? ["\nstream\n", stream, "\nendstream"] : []),
      "\nendobj\n",
    );
  }

  async add(file: Buffer): Promise<void> {
    if (this.offset === 0) await this.put("%PDF-1.7\n%\xff\xff\xff\xff\n");
    const source = readPdf(file);
    /** Number of an object of this file in the joined one. */
    const moved = new Map<number, number>([[source.tree, 2]]);
    const move = async (id: number): Promise<number> => {
      const before = moved.get(id);
      if (before !== undefined) return before;
      const { body, stream } = source.read(id);
      const isPage = source.pages.includes(id);
      if (isPage) {
        this.places.push(0);
        moved.set(id, this.places.length);
      }
      for (const { ref } of body.pieces) if (ref !== undefined) await move(ref);
      const text = body.pieces
        .map(({ text, ref }) => (ref === undefined ? text : `${moved.get(ref)} 0 R`))
        .join("");
      const page = moved.get(id);
      if (page !== undefined) {
        await this.object(page, text, stream);
        return page;
      }
      const hash = createHash("sha256").update(text, "latin1").update("\0");
      if (stream) hash.update(stream);
      const key = hash.digest("base64");
      let number = this.known.get(key);
      if (number === undefined) {
        this.places.push(0);
        number = this.places.length;
        this.known.set(key, number);
        await this.object(number, text, stream);
      }
      moved.set(id, number);
      return number;
    };
    for (const page of source.pages) this.pages.push(await move(page));
  }

  async finish({ title, language }: { title: string; language: string }): Promise<void> {
    if (this.pages.length === 0) throw new Error("A joined PDF needs a page.");
    await this.object(
      1,
      `<< /Type /Catalog /Pages 2 0 R /Lang (${language}) /ViewerPreferences << /DisplayDocTitle true >> >>`,
    );
    await this.object(
      2,
      `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages
        .map((id) => `${id} 0 R`)
        .join(" ")}] >>`,
    );
    const name = Buffer.from(`\ufeff${title}`, "utf16le").swap16().toString("hex");
    this.places.push(0);
    const info = this.places.length;
    await this.object(info, `<< /Title <${name}> >>`);
    const table = this.offset;
    await this.put(
      `xref\n0 ${this.places.length + 1}\n0000000000 65535 f \n`,
      this.places.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join(""),
      `trailer\n<< /Size ${this.places.length + 1} /Root 1 0 R /Info ${info} 0 R >>\n`,
      `startxref\n${table}\n%%EOF\n`,
    );
  }
}

/** The text of an object, cut where it names another one. */
interface Body {
  pieces: { text: string; ref?: number }[];
  /** Place behind the last piece. */
  end: number;
}

const unreadable = () => new Error("This PDF cannot be joined.");
/** Bytes of a file that are looked at for its last lines. */
const TAIL = 2048;

function readPdf(file: Buffer) {
  const tail = file.toString("latin1", Math.max(0, file.length - TAIL));
  const table = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1] ?? Number.NaN);
  if (!Number.isInteger(table) || file.toString("latin1", table, table + 4) !== "xref")
    throw unreadable();
  const end = file.toString("latin1", table);
  const places = new Map<number, number>();
  const head = /^xref\s+0 (\d+)\s+/.exec(end);
  if (!head) throw unreadable();
  const rows = end.slice(head[0].length).matchAll(/(\d{10}) \d{5} ([nf])\s+/g);
  let id = 0;
  for (const [, place, use] of rows) {
    if (use === "n") places.set(id, Number(place));
    id += 1;
  }
  const trailer = end.slice(end.indexOf("trailer"));
  if (/\/Encrypt\b/.test(trailer)) throw unreadable();
  const root = Number(/\/Root (\d+) 0 R/.exec(trailer)?.[1]);

  function read(id: number): { body: Body; stream?: Buffer } {
    const place = places.get(id);
    if (place === undefined) throw unreadable();
    const start = file.indexOf("obj", place) + 3;
    const body = cut(file, start);
    if (file.toString("latin1", body.end, body.end + 6) !== "stream") return { body };
    const text = body.pieces.map((piece) => (piece.ref === undefined ? piece.text : "")).join("");
    const length = Number(/\/Length (\d+)/.exec(text)?.[1] ?? Number.NaN);
    const from = file.indexOf("\n", body.end) + 1;
    if (!Number.isInteger(length)) throw unreadable();
    if (!/^\s*endstream/.test(file.toString("latin1", from + length, from + length + 12)))
      throw unreadable();
    return { body, stream: file.subarray(from, from + length) };
  }
  const refsOf = (id: number, key: string): number[] => {
    const { pieces } = read(id).body;
    const at = pieces.findIndex(({ text, ref }) => ref === undefined && text.endsWith(key));
    const found: number[] = [];
    for (const { text, ref } of pieces.slice(at + 1)) {
      if (ref !== undefined) found.push(ref);
      else if (text.trim()) break;
    }
    return at < 0 ? [] : found;
  };
  const [tree = -1] = refsOf(root, "/Pages ");
  const pages = refsOf(tree, "/Kids [");
  if (pages.length === 0) throw unreadable();
  return { tree, pages, read };
}

/** Reads one value, up to its stream or its end; a text that looks like a reference stays one. */
function cut(file: Buffer, start: number): Body {
  const pieces: Body["pieces"] = [];
  let from = start;
  let at = start;
  const flush = (end: number) => {
    if (end > from) pieces.push({ text: file.toString("latin1", from, end) });
  };
  while (at < file.length) {
    const byte = file[at] as number;
    if (byte === 0x28) {
      // A text in brackets; brackets inside it are in pairs or behind a backslash.
      let depth = 1;
      at += 1;
      while (depth > 0 && at < file.length) {
        const inner = file[at];
        if (inner === 0x5c) at += 1;
        else if (inner === 0x28) depth += 1;
        else if (inner === 0x29) depth -= 1;
        at += 1;
      }
    } else if (byte >= 0x30 && byte <= 0x39) {
      const [all, digits] = /^(\d+)(?: 0 R\b)?/.exec(file.toString("latin1", at, at + 24)) ?? [];
      if (!all) throw unreadable();
      if (all !== digits) {
        flush(at);
        pieces.push({ text: "", ref: Number(digits) });
        from = at + all.length;
      }
      at += all.length;
    } else if (byte === 0x2f) {
      // A name such as /F1 holds digits that are no number.
      at += 1;
      while (at < file.length && !/[\s/<>[\]()]/.test(String.fromCharCode(file[at] as number)))
        at += 1;
    } else if (byte === 0x3c && file[at + 1] === 0x3c) at += 2;
    else if (byte === 0x3c) {
      at = file.indexOf(">", at) + 1;
      if (at === 0) throw unreadable();
    } else if (byte === 0x73 && file.toString("latin1", at, at + 6) === "stream") break;
    else if (byte === 0x65 && file.toString("latin1", at, at + 6) === "endobj") break;
    else at += 1;
  }
  let end = at;
  while (end > from && /\s/.test(String.fromCharCode(file[end - 1] as number))) end -= 1;
  flush(end);
  const [first] = pieces;
  if (first && first.ref === undefined) first.text = first.text.trimStart();
  return { pieces, end: at };
}
