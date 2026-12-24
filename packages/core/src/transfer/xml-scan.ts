/** The markup is not XML as spreadsheets write it. */
export class XmlError extends Error {}

export interface XmlHandler {
  /** `name` without its namespace prefix, `attributes` as written; read them with `attribute`. */
  open(name: string, attributes: string): void;
  close(name: string): void;
  /** May come in several pieces for one element. */
  text(text: string): void;
}

const MAX_TAG = 256 * 1024;
const MAX_PENDING = 4 * 1024 * 1024;
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeXml(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{1,8}));/gi, (raw, hex, dec, name) => {
    if (name) return ENTITIES[name] ?? raw;
    const code = hex ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

const patterns = new Map<string, RegExp>();
/** The value of an attribute, with any namespace prefix or none. */
export function attribute(attributes: string, name: string): string | undefined {
  let pattern = patterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    patterns.set(name, pattern);
  }
  const match = pattern.exec(attributes);
  return match ? decodeXml(match[1] ?? match[2] ?? "") : undefined;
}

/**
 * Reads markup piece by piece without building a tree, so its size costs time but no memory.
 * Document type declarations are refused: entities could name other files or grow without end.
 */
export class XmlScanner {
  private pending = "";

  constructor(private readonly handler: XmlHandler) {}

  push(piece: string): void {
    const text = this.pending + piece;
    let at = 0;
    while (at < text.length) {
      const tag = text.indexOf("<", at);
      if (tag < 0) break;
      if (tag > at) this.handler.text(decodeXml(text.slice(at, tag)));
      at = tag;
      const next = this.markup(text, tag);
      if (next < 0) break;
      at = next;
    }
    this.pending = text.slice(at);
    if (this.pending.length > MAX_PENDING) throw new XmlError("Too long.");
  }

  end(): void {
    if (this.pending.trim()) throw new XmlError("Cut off.");
  }

  /** Handles the markup at `at`; answers where it ends, or -1 when the rest is still missing. */
  private markup(text: string, at: number): number {
    const second = text[at + 1];
    if (second === undefined) return -1;
    if (second === "?") return after(text, "?>", at);
    if (second === "!") {
      if (text.startsWith("<!--", at)) return after(text, "-->", at + 4);
      if (text.startsWith("<![CDATA[", at)) {
        const end = text.indexOf("]]>", at);
        if (end < 0) return -1;
        this.handler.text(text.slice(at + 9, end));
        return end + 3;
      }
      if ("<![CDATA[".startsWith(text.slice(at)) || "<!--".startsWith(text.slice(at))) return -1;
      throw new XmlError("Not allowed.");
    }
    let quote = 0;
    let end = at + 1;
    for (; end < text.length; end++) {
      const code = text.charCodeAt(end);
      if (quote) {
        if (code === quote) quote = 0;
      } else if (code === 0x22 || code === 0x27) quote = code;
      else if (code === 0x3e) break;
      if (end - at > MAX_TAG) throw new XmlError("Too long.");
    }
    if (end === text.length) return -1;
    if (second === "/") {
      this.handler.close(local(text.slice(at + 2, end).trim()));
      return end + 1;
    }
    const alone = text[end - 1] === "/";
    const body = text.slice(at + 1, alone ? end - 1 : end);
    const space = body.search(/\s/);
    const name = local(space < 0 ? body : body.slice(0, space));
    this.handler.open(name, space < 0 ? "" : body.slice(space));
    if (alone) this.handler.close(name);
    return end + 1;
  }
}

const local = (name: string) => name.slice(name.indexOf(":") + 1);
const after = (text: string, mark: string, from: number) => {
  const end = text.indexOf(mark, from);
  return end < 0 ? -1 : end + mark.length;
};
