/** Why an expression is refused; keys of the error catalog. */
export const FORMULA_ERRORS = {
  formulaEmpty: "Formula expression cannot be empty.",
  formulaTooLong: "The formula is longer than {max} characters.",
  formulaTooDeep: "The formula is nested too deeply.",
  formulaSyntax: 'The formula cannot be read at character {at}: "{found}".',
  formulaEnd: "The formula ends too early.",
  formulaField: 'The formula cannot use the field "{field}".',
  formulaFunction: 'There is no function "{name}".',
  formulaArguments: "{name} was given the wrong number of values.",
  formulaValue: "{name} cannot use this kind of value (character {at}).",
  formulaUnit: "The unit of {name} has to be one of {units}, in single quotes.",
  formulaReturn: "The formula gives another kind of value than its return type.",
  formulaCycle: 'The formula of "{field}" uses its own result.',
  formulaRefreshLimit: "At most {max} formulas of a module can refresh by themselves.",
} as const;
export type FormulaErrorKey = keyof typeof FORMULA_ERRORS;

export class FormulaError extends Error {
  override name = "FormulaError";
  constructor(
    readonly key: FormulaErrorKey,
    readonly values: Record<string, string> = {},
  ) {
    super(FORMULA_ERRORS[key].replace(/\{(\w+)\}/g, (_, name) => values[name] ?? ""));
  }
}

export const MAX_FORMULA_LENGTH = 5000;
export const MAX_FORMULA_DEPTH = 50;
/** Levels of the whole tree: every operator of a chain such as `a + b + c` adds one. */
const MAX_LEVELS = 300;

export type FormulaNode =
  | { kind: "literal"; value: number | string | boolean; at: number }
  | { kind: "field"; name: string; at: number }
  | { kind: "call"; name: string; args: readonly FormulaNode[]; at: number; levels: number };

type Token = {
  kind: "number" | "string" | "field" | "name" | "sign" | "end";
  text: string;
  at: number;
};

const SPACE = /\s+/y;
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const FIELD = /\$\{([^{}]{1,200})\}/y;
const STRING = /'((?:[^'\\]|\\.|'')*)'/y;
const SIGN = /==|!=|<=|>=|<>|&&|\|\||[-+*/%<>=!(),]/y;

function tokens(source: string): Token[] {
  const found: Token[] = [];
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(source);
  };
  const add = (kind: Token["kind"], match: RegExpExecArray, text: string) => {
    found.push({ kind, text, at });
    at += match[0].length;
  };
  while (at < source.length) {
    const space = take(SPACE);
    if (space) {
      at += space[0].length;
      continue;
    }
    const number = take(NUMBER);
    const field = take(FIELD);
    const text = take(STRING);
    const name = take(NAME);
    const sign = take(SIGN);
    if (number) add("number", number, number[0]);
    else if (field) add("field", field, (field[1] ?? "").trim());
    else if (text)
      add(
        "string",
        text,
        (text[1] ?? "").replace(/''|\\(.)/g, (_all, c) => c ?? "'"),
      );
    else if (name) add("name", name, name[0]);
    else if (sign) add("sign", sign, sign[0]);
    else throw new FormulaError("formulaSyntax", { at: String(at + 1), found: source[at] ?? "" });
  }
  found.push({ kind: "end", text: "", at });
  return found;
}

/** Operators from the loosest to the tightest; those of one row are read from left to right. */
const LEVELS: readonly (readonly string[])[] = [
  ["||"],
  ["&&"],
  ["==", "=", "!=", "<>", "<", ">", "<=", ">="],
  ["+", "-"],
  ["*", "/", "%"],
];
const SAME: Readonly<Record<string, string>> = { "=": "==", "<>": "!=" };

/**
 * Reads an expression into a tree. An operator is a call of its own sign. The parser only reads:
 * nothing in an expression is ever run as code.
 */
export function parseFormula(source: string): FormulaNode {
  if (!source.trim()) throw new FormulaError("formulaEmpty");
  if (source.length > MAX_FORMULA_LENGTH)
    throw new FormulaError("formulaTooLong", { max: String(MAX_FORMULA_LENGTH) });
  const list = tokens(source);
  let index = 0;
  let depth = 0;
  const peek = () => list[index] as Token;
  const wrong = (token: Token): never => {
    if (token.kind === "end") throw new FormulaError("formulaEnd");
    throw new FormulaError("formulaSyntax", { at: String(token.at + 1), found: token.text });
  };
  const isSign = (text: string) => peek().kind === "sign" && peek().text === text;
  const expect = (text: string) => {
    if (!isSign(text)) wrong(peek());
    index++;
  };

  function call(name: string, args: readonly FormulaNode[], at: number): FormulaNode {
    const levels = 1 + Math.max(0, ...args.map((arg) => (arg.kind === "call" ? arg.levels : 0)));
    if (levels > MAX_LEVELS) throw new FormulaError("formulaTooDeep");
    return { kind: "call", name, args, at, levels };
  }
  function binary(level: number): FormulaNode {
    const signs = LEVELS[level];
    if (!signs) return unary();
    let left = binary(level + 1);
    while (peek().kind === "sign" && signs.includes(peek().text)) {
      const { text, at } = peek();
      index++;
      left = call(SAME[text] ?? text, [left, binary(level + 1)], at);
    }
    return left;
  }
  function nested<T>(read: () => T): T {
    if (++depth > MAX_FORMULA_DEPTH) throw new FormulaError("formulaTooDeep");
    const result = read();
    depth--;
    return result;
  }
  function unary(): FormulaNode {
    const token = peek();
    if (isSign("-") || isSign("!")) {
      index++;
      const operand = nested(unary);
      return call(token.text === "-" ? "negate" : "not", [operand], token.at);
    }
    return primary();
  }
  function primary(): FormulaNode {
    const token = peek();
    index++;
    const { at } = token;
    if (token.kind === "number") return { kind: "literal", value: Number(token.text), at };
    if (token.kind === "string") return { kind: "literal", value: token.text, at };
    if (token.kind === "field") return { kind: "field", name: token.text, at };
    if (token.kind === "sign" && token.text === "(") {
      const inner = nested(() => binary(0));
      expect(")");
      return inner;
    }
    if (token.kind !== "name") return wrong(token);
    const name = token.text.toLowerCase();
    if (!isSign("(")) {
      if (name === "true" || name === "false")
        return { kind: "literal", value: name === "true", at };
      return wrong(token);
    }
    index++;
    const args: FormulaNode[] = [];
    if (!isSign(")"))
      nested(() => {
        for (;;) {
          args.push(binary(0));
          if (!isSign(",")) break;
          index++;
        }
      });
    expect(")");
    return call(token.text, args, at);
  }

  const tree = binary(0);
  if (peek().kind !== "end") wrong(peek());
  return tree;
}

/** Rewrites parsed field tokens while preserving the original expression and its string literals. */
export function renameFormulaFields(source: string, rename: (field: string) => string): string {
  let next = source;
  for (const token of tokens(source).reverse()) {
    if (token.kind !== "field") continue;
    const field = rename(token.text);
    if (field === token.text) continue;
    const end = source.indexOf("}", token.at) + 1;
    const original = source.slice(token.at, end);
    next = next.slice(0, token.at) + original.replace(token.text, field) + next.slice(end);
  }
  return next;
}
