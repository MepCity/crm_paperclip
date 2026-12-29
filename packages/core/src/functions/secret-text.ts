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

/** A sign that is written with backslashes, or that JSON would write with some. */
interface Marked {
  /** Its first unit in the plain text. */
  unit: number;
  /** The backslashes right before it. */
  slashes: number;
  /** `code`: as four digits; `control`: a control character as it is. */
  kind: "sign" | "code" | "control";
}
/**
 * A text without the ways it can be escaped in JSON, also in JSON that is a text of other JSON: no
 * backslashes, and a control character as the letters that stand for it there. Texts that are not
 * the same can be the same here: `marked` tells them apart.
 */
interface Plain {
  text: string;
  /** Where each unit of `text` begins and ends in the original; undefined when they are the same. */
  at?: { from: number[]; bare: number[]; to: number[] };
  marked: Marked[];
  /** The backslashes at the end, and the most there are in one place. */
  tail: number;
  most: number;
}
function plain(source: string): Plain {
  if (!source.includes("\\") && !CONTROL.test(source))
    return { text: source, marked: [], tail: 0, most: 0 };
  const parts: string[] = [];
  const found = { from: [] as number[], bare: [] as number[], to: [] as number[] };
  const marked: Marked[] = [];
  let [tail, most] = [0, 0];
  /** `bare`: where it begins without the backslashes before it. */
  const add = (text: string, start: number, bare: number, end: number, kind: Marked["kind"]) => {
    if (bare > start || kind !== "sign")
      marked.push({ unit: found.from.length, slashes: bare - start, kind });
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
    most = Math.max(most, at - start);
    if (at === source.length) {
      tail = at - start;
      break;
    }
    const sign = source[at] as string;
    const code = at > start && sign === "u" ? source.slice(at + 1, at + 5) : "";
    if (/^[0-9a-f]{4}$/i.test(code)) {
      const written = String.fromCharCode(Number.parseInt(code, 16));
      add(CONTROL.test(written) ? control(written) : written, start, at, at + 5, "code");
      at += 5;
    } else {
      const isControl = CONTROL.test(sign);
      add(isControl ? control(sign) : sign, start, at, at + 1, isControl ? "control" : "sign");
      at++;
    }
  }
  return { text: parts.join(""), at: found, marked, tail, most };
}

const SIGN = { slashes: 0, kind: "sign" } as const;
/**
 * How many backslashes stand before a sign of a secret in JSON within JSON, `depth` times; of
 * those that are there, for a sign that can be written in several ways. Undefined: never so.
 */
function slashesFor(
  sign: string,
  secret: Pick<Marked, "slashes" | "kind">,
  there: Pick<Marked, "slashes" | "kind">,
  depth: number,
): number | undefined {
  const times = 2 ** depth;
  const own = secret.slashes * times;
  const more = there.slashes - own;
  if (secret.kind === "code") return there.kind === "code" ? own : undefined;
  if (there.kind === "code")
    // Escaped at any of the depths, and its backslash again at those after it.
    return depth && more > 0
      ? own + 2 ** Math.min(depth - 1, Math.floor(Math.log2(more)))
      : undefined;
  if (there.kind === "control") return secret.kind === "control" ? own : undefined;
  if (secret.kind === "control") return depth ? own + times / 2 : undefined;
  if (sign === '"') return own + times - 1;
  if (sign === "/" || sign === "'") return own + Math.max(0, Math.min(more, times - 1));
  return own;
}

/** Where a secret that `source` has at this unit begins and ends; null when it only looks so. */
function whole(
  source: string,
  there: Plain,
  first: number,
  secret: Plain,
): [from: number, to: number] | null {
  const next = first + secret.text.length;
  const { at, marked } = there;
  if (!at && !secret.marked.length && !secret.tail) return [first, next];
  let low = 0;
  for (let high = marked.length; low < high; ) {
    const middle = (low + high) >> 1;
    if ((marked[middle] as Marked).unit < first) low = middle + 1;
    else high = middle;
  }
  const end = at ? (at.to[next - 1] as number) : next;
  let after = end;
  while (source[after] === "\\") after++;
  const deepest = there.most ? Math.floor(Math.log2(there.most)) + 1 : 0;
  for (let depth = deepest; depth >= 0; depth--) {
    let start = at ? (at.bare[first] as number) : first;
    /** Whether every sign from `unit` on has as many backslashes as at this depth. */
    const fits = (unit: number, i: number, j: number): boolean => {
      for (let here = unit; here < next; ) {
        const mine = secret.marked[i];
        const its = marked[j];
        const own = mine && first + mine.unit === here ? mine : SIGN;
        const found = its?.unit === here ? its : SIGN;
        if (own !== SIGN) i++;
        if (found !== SIGN) j++;
        const needed = slashesFor(secret.text[here - first] as string, own, found, depth);
        if (needed === undefined || needed > found.slashes) return false;
        // Those before the first sign may belong to what is before the secret.
        if (here === first) start -= needed;
        else if (needed !== found.slashes) return false;
        // Signs without a backslash in both are the same.
        const [one, other] = [secret.marked[i], marked[j]];
        here = Math.min(one ? first + one.unit : next, other?.unit ?? next);
      }
      return true;
    };
    if (!fits(first, 0, low)) continue;
    const closing = secret.tail * 2 ** depth;
    if (after - end >= closing) return [start, end + closing];
    if (source[after] === CUT) return [start, after];
  }
  return null;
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
    word: plain(word),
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
    const there = plain(source);
    const { text } = there;
    const found: (readonly [from: number, to: number, shown: string])[] = [];
    for (const { word, pattern } of words) {
      if (pattern) {
        for (const { 0: hit, index } of source.matchAll(pattern))
          found.push([index, index + hit.length, HIDDEN]);
        continue;
      }
      for (let i = text.indexOf(word.text); i >= 0; ) {
        const range = whole(source, there, i, word);
        if (range) found.push([...range, HIDDEN]);
        i = text.indexOf(word.text, i + (range ? word.text.length : 1));
      }
    }
    for (let end = source.indexOf(CUT); end >= 0; end = source.indexOf(CUT, end + 1)) {
      // An escape that was cut in two tells nothing any more.
      const before = source.slice(0, end).replace(/\\+(?:u[0-9a-f]{0,3})?$/i, "");
      const kept = plain(before);
      const begun = Math.max(
        ...words.map(({ word }) => (word.text ? begunAtEnd(kept.text, word.text) : 0)),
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
