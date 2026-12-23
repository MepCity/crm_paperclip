/**
 * Texts of a component can hold expressions: `{{ search.value }}`, `{{ stock.result[0].Name }}`,
 * `{{ owner || 'nobody' }}`. They name values and nothing else: there are no calls, no operators
 * but `||`, and a name reaches only what the page itself put there. Nothing is ever evaluated as
 * code.
 */

export type Expression = readonly Operand[];
type Operand = { path: readonly (string | number)[] } | { value: string | number | boolean | null };
type Piece = string | Expression;
export class ExpressionError extends Error {
  constructor(readonly found: string) {
    super(`Not an expression: ${found}`);
  }
}
export type Scope = Readonly<Record<string, unknown>>;

const TOKEN =
  /\s*(?:(\|\|)|(\.)|\[\s*(\d{1,6})\s*\]|\[\s*(?:'([^']*)'|"([^"]*)")\s*\]|'([^']*)'|"([^"]*)"|(-?\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*))/y;
const WORDS: Readonly<Record<string, boolean | null>> = { true: true, false: false, null: null };

function parseOne(source: string): Expression {
  const operands: Operand[] = [];
  let path: (string | number)[] | null = null;
  /** What may come next: a value, or something behind one. */
  let open = true;
  let dot = false;
  const fail = (): never => {
    throw new ExpressionError(source.trim());
  };
  const end = source.trimEnd().length;
  let at = 0;
  while (at < end) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(source);
    if (!match) return fail();
    at = TOKEN.lastIndex;
    const [, or, point, index, one, two, text, quoted, number, word] = match;
    if (or) {
      if (open || dot) fail();
      open = true;
      path = null;
    } else if (point) {
      if (open || dot || !path) fail();
      dot = true;
    } else if (index !== undefined || one !== undefined || two !== undefined) {
      if (open || dot || !path) return fail();
      path.push(index === undefined ? ((one ?? two) as string) : Number(index));
    } else if (word !== undefined && dot && path) {
      path.push(word);
      dot = false;
    } else {
      if (!open) fail();
      open = false;
      const literal = text ?? quoted;
      if (literal !== undefined) operands.push({ value: literal });
      else if (number !== undefined) operands.push({ value: Number(number) });
      else if (word !== undefined && Object.hasOwn(WORDS, word))
        operands.push({ value: WORDS[word] as boolean | null });
      else {
        path = [word as string];
        operands.push({ path });
      }
    }
  }
  if (open || dot) fail();
  return operands;
}

/** Throws `ExpressionError` for a text that cannot be read. */
export function parseTemplate(text: string): readonly Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (;;) {
    const start = text.indexOf("{{", at);
    if (start < 0) break;
    const end = text.indexOf("}}", start);
    if (end < 0) throw new ExpressionError(text.slice(start, start + 40));
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(parseOne(text.slice(start + 2, end)));
    at = end + 2;
  }
  if (at < text.length) pieces.push(text.slice(at));
  return pieces;
}

function look(path: readonly (string | number)[], scope: Scope): unknown {
  let value: unknown = scope;
  for (const step of path) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, step)) return null;
    value = (value as Record<string | number, unknown>)[step];
  }
  return value ?? null;
}
const isBlank = (value: unknown) => value === null || value === undefined || value === "";
function answer(expression: Expression, scope: Scope): unknown {
  let value: unknown = null;
  for (const operand of expression) {
    value = "path" in operand ? look(operand.path, scope) : operand.value;
    if (!isBlank(value)) return value;
  }
  return value;
}

/** A value as a person or a query reads it; records and lists by the names they carry. */
export function plainText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const { name, id } = value as { name?: unknown; id?: unknown };
    return plainText(name ?? id ?? "");
  }
  return String(value);
}

const read = (text: string): readonly Piece[] => {
  try {
    return parseTemplate(text);
  } catch {
    // An unfinished text of a draft shows as it was typed.
    return [text];
  }
};
export const fillTemplate = (text: string, scope: Scope): string =>
  text.includes("{{")
    ? read(text)
        .map((piece) => (typeof piece === "string" ? piece : plainText(answer(piece, scope))))
        .join("")
    : text;

/** An address with its values written so that none of them can become another part of it. */
export const fillAddress = (text: string, scope: Scope): string =>
  read(text)
    .map((piece, index) => {
      if (typeof piece === "string") return piece;
      const value = plainText(answer(piece, scope));
      // What stands first is the address itself, not a part of one.
      return index === 0 ? value : encodeURIComponent(value);
    })
    .join("");

/** Every path a text names, such as `["stock", "result", 0, "Name"]`. */
export function pathsIn(text: string): (readonly (string | number)[])[] {
  if (!text.includes("{{")) return [];
  return read(text).flatMap((piece) =>
    typeof piece === "string"
      ? []
      : piece.flatMap((operand) => ("path" in operand ? [operand.path] : [])),
  );
}
