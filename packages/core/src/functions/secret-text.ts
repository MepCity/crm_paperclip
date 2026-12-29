import { HIDDEN } from "./model";

/** Ends a text that was cut before its secrets were hidden; the runner writes it. */
export const CUT = "\uFDD0";

/** Texts shorter than this are found in any other text by chance. */
const FOUND_BY_CHANCE = 3;
const CONTROL = /\p{Cc}/u;
const NAMED: Readonly<Record<string, string>> = {
  "\b": "b",
  "\f": "f",
  "\n": "n",
  "\r": "r",
  "\t": "t",
};

/**
 * A text without the ways it can be escaped in JSON, also in JSON that is a text of other JSON: no
 * backslashes, and a control character as the letters that stand for it there.
 */
interface Plain {
  text: string;
  /** Where each unit of `text` begins and ends in the original; undefined when they are the same. */
  at?: { from: number[]; bare: number[]; to: number[] };
}
function plain(source: string): Plain {
  if (!source.includes("\\") && !CONTROL.test(source)) return { text: source };
  const parts: string[] = [];
  const found = { from: [] as number[], bare: [] as number[], to: [] as number[] };
  /** `bare`: where it begins without the backslashes before it. */
  const add = (text: string, start: number, bare: number, end: number) => {
    parts.push(text);
    for (let i = 0; i < text.length; i++) {
      found.from.push(start);
      found.bare.push(bare);
      found.to.push(end);
    }
  };
  const control = (sign: string) =>
    NAMED[sign] ?? `u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`;
  for (let at = 0; at < source.length; ) {
    const start = at;
    while (source[at] === "\\") at++;
    if (at === source.length) break;
    const sign = source[at] as string;
    const code = at > start && sign === "u" ? source.slice(at + 1, at + 5) : "";
    if (/^[0-9a-f]{4}$/i.test(code)) {
      const written = String.fromCharCode(Number.parseInt(code, 16));
      add(CONTROL.test(written) ? control(written) : written, start, start, at + 5);
      at += 5;
    } else {
      add(CONTROL.test(sign) ? control(sign) : sign, start, at, at + 1);
      at++;
    }
  }
  return { text: parts.join(""), at: found };
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** A short secret counts where it stands on its own: 7 is not a part of 17, nor "le" of "table". */
function shortPattern(secret: string): RegExp {
  const kind = (sign = "") =>
    /\p{L}/u.test(sign) ? "\\p{L}" : /\d/.test(sign) ? "\\d" : undefined;
  const signs = [...secret];
  const written = signs.map((sign) => {
    const escaped = JSON.stringify(sign).slice(1, -1);
    if (sign === "\\") return "\\\\+";
    if (sign === '"' || sign === "/") return `\\\\*${literal(sign)}`;
    return escaped === sign ? literal(sign) : `(?:${sign}|\\\\+${literal(escaped.slice(1))})`;
  });
  const [before, after] = [kind(signs[0]), kind(signs.at(-1))];
  return new RegExp(
    `${before ? `(?<!${before})` : ""}${written.join("")}${after ? `(?!${after})` : ""}`,
    "gu",
  );
}

/** How many units at the end of `text` are the beginning of `secret`, but not all of it. */
function begunAtEnd(text: string, secret: string): number {
  const back = new Int32Array(secret.length);
  for (let i = 1, k = 0; i < secret.length; i++) {
    while (k && secret[i] !== secret[k]) k = back[k - 1] as number;
    if (secret[i] === secret[k]) k++;
    back[i] = k;
  }
  let k = 0;
  for (let i = Math.max(0, text.length - secret.length + 1); i < text.length; i++) {
    while (k && text[i] !== secret[k]) k = back[k - 1] as number;
    if (text[i] === secret[k]) k++;
  }
  return k;
}

/** Hides these secrets in a text: whole ones wherever they are, begun ones where it was cut. */
export function secretHider(secrets: Iterable<string>): (source: string) => string {
  const words = [...secrets].map((word) => ({
    text: plain(word).text,
    /** The backslashes before the first and after the last sign belong to the secret. */
    opens: /^["\\/\p{Cc}]/u.test(word),
    closes: word.endsWith("\\"),
    pattern:
      word.length < FOUND_BY_CHANCE
        ? shortPattern(word)
        : // Nothing is left of a secret of backslashes, so it is looked for as it is.
          /^\\+$/.test(word)
          ? /\\{3,}/g
          : undefined,
  }));
  return (source) => {
    if (!words.length) return source.replaceAll(CUT, "…");
    const { text, at } = plain(source);
    const found: (readonly [from: number, to: number, shown: string])[] = [];
    for (const { text: word, opens, closes, pattern } of words) {
      if (pattern) {
        for (const { 0: hit, index } of source.matchAll(pattern))
          found.push([index, index + hit.length, HIDDEN]);
        continue;
      }
      for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) {
        const next = i + word.length;
        const last = closes ? (at ? (at.from[next] ?? source.length) : next) : next;
        found.push([
          at ? ((opens ? at.from : at.bare)[i] as number) : i,
          !at || closes ? last : (at.to[next - 1] as number),
          HIDDEN,
        ]);
      }
    }
    for (let end = source.indexOf(CUT); end >= 0; end = source.indexOf(CUT, end + 1)) {
      // An escape that was cut in two tells nothing any more.
      const before = source.slice(0, end).replace(/\\+(?:u[0-9a-f]{0,3})?$/i, "");
      const kept = plain(before);
      const begun = Math.max(
        ...words.map(({ text: word }) => (word ? begunAtEnd(kept.text, word) : 0)),
      );
      const first = kept.text.length - begun;
      found.push([begun ? (kept.at?.from[first] ?? first) : before.length, end + 1, "…"]);
    }
    found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    let shown = "";
    let done = 0;
    for (const [from, to, instead] of found) {
      if (from >= done) shown += source.slice(done, from) + instead;
      done = Math.max(done, to);
    }
    return shown + source.slice(done);
  };
}
