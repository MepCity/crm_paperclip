/**
 * The query language of the reference: SELECT … FROM … WHERE … GROUP BY … ORDER BY … LIMIT.
 * A text becomes a tree of plain values and nothing else; the tree is answered by the record
 * engine, so no part of a text ever reaches the database.
 */

export const QUERY_LIMITS = {
  text: 10_000,
  /** Queries one organization keeps. */
  queries: 200,
  fields: 50,
  /** Related modules one query reaches. */
  relations: 2,
  criteria: 25,
  values: 100,
  orderBy: 10,
  groupBy: 4,
  aggregates: 5,
  defaultRows: 200,
  rows: 2_000,
  offset: 100_000,
  milliseconds: 5_000,
  answerBytes: 1_000_000,
} as const;

export const AGGREGATES = ["COUNT", "SUM", "AVG", "MIN", "MAX"] as const;
export type Aggregate = (typeof AGGREGATES)[number];
export type Compare = "=" | "!=" | "<" | "<=" | ">" | ">=";
export type Value = string | number | boolean | { param: string };

export interface Column {
  /** API names from the module of the query on: `["Account_Name", "Industry"]`. */
  path: readonly string[];
  aggregate?: Aggregate;
  alias?: string;
  at: number;
}
export type Condition =
  | { all: readonly Condition[] }
  | { any: readonly Condition[] }
  | ({ path: readonly string[]; at: number } & Test);
export type Test =
  | { op: Compare; value: Value }
  | { op: "in" | "not in"; values: readonly Value[] }
  | { op: "between" | "not between"; from: Value; to: Value }
  /** `%text%`, `text%` or `%text`; without `%` the whole text. */
  | { op: "like" | "not like"; value: Value; start: boolean; end: boolean }
  | { op: "is null" | "is not null" };
export interface Query {
  columns: readonly Column[];
  module: string;
  moduleAt: number;
  where?: Condition;
  groupBy: readonly Column[];
  orderBy: readonly (Column & { order: "asc" | "desc" })[];
  limit?: number | { param: string };
  offset?: number | { param: string };
  /** Names of the values asked for at a run, in the order of the text. */
  params: readonly string[];
}

export type QueryProblem =
  | "queryUnexpected"
  | "queryEnd"
  | "queryText"
  | "queryTooMany"
  | "queryModule"
  | "queryField"
  | "queryFieldKind"
  | "queryCompare"
  | "queryValue"
  | "queryGroup"
  | "queryAggregate"
  | "queryRange"
  | "queryParam";

/** What is wrong with a text, and where. */
export class QueryError extends Error {
  readonly line: number;
  readonly column: number;
  constructor(
    readonly problem: QueryProblem,
    readonly at: number,
    text: string,
    readonly found = "",
    readonly max = 0,
  ) {
    super(problem);
    const before = text.slice(0, at).split("\n");
    this.line = before.length;
    this.column = (before.at(-1)?.length ?? 0) + 1;
  }
}

type Token = { at: number; end: number } & (
  | { kind: "word" | "sign" | "param"; text: string }
  | { kind: "text"; text: string }
  | { kind: "number"; text: string; value: number }
  | { kind: "end"; text: "" }
);

const PARAM = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,49})\s*\}\}/y;
const WORD = /[A-Za-z$][A-Za-z0-9_$]*/y;
const NUMBER = /-?\d+(?:\.\d+)?/y;
const SIGN = /<=|>=|!=|<>|[=<>(),.*]/y;

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(text);
  };
  while (at < text.length) {
    if (/\s/.test(text[at] as string)) {
      at++;
      continue;
    }
    const start = at;
    if (text[at] === "'") {
      let value = "";
      for (at++; ; at++) {
        if (at >= text.length) throw new QueryError("queryText", start, text);
        if (text[at] === "\\" && at + 1 < text.length) value += text[++at];
        else if (text[at] !== "'") value += text[at];
        else if (text[at + 1] === "'") value += text[++at];
        else break;
      }
      at++;
      out.push({ kind: "text", text: value, at: start, end: at });
      continue;
    }
    const param = take(PARAM);
    const word = param ? null : take(WORD);
    const number = param || word ? null : take(NUMBER);
    const sign = param || word || number ? null : take(SIGN);
    const found = param ?? word ?? number ?? sign;
    if (!found) throw new QueryError("queryUnexpected", at, text, text[at]);
    at += found[0].length;
    const place = { at: start, end: at };
    if (param) out.push({ kind: "param", text: param[1] as string, ...place });
    else if (word) out.push({ kind: "word", text: word[0], ...place });
    else if (number)
      out.push({ kind: "number", text: number[0], value: Number(number[0]), ...place });
    else out.push({ kind: "sign", text: found[0] === "<>" ? "!=" : found[0], ...place });
  }
  out.push({ kind: "end", text: "", at: text.length, end: text.length });
  return out;
}

const RESERVED = new Set(
  "select from where group order by limit offset and or not in like between is null as asc desc".split(
    " ",
  ),
);
const COMPARES = new Set(["=", "!=", "<", "<=", ">", ">="]);

export function parseQuery(text: string): Query {
  if (text.length > QUERY_LIMITS.text)
    throw new QueryError("queryTooMany", 0, "", "text", QUERY_LIMITS.text);
  const list = tokens(text);
  let index = 0;
  const params = new Set<string>();
  let criteria = 0;
  let depth = 0;

  const peek = (ahead = 0) => list[Math.min(index + ahead, list.length - 1)] as Token;
  const next = () => {
    const token = peek();
    if (token.kind !== "end") index++;
    return token;
  };
  const fail = (token = peek()): never => {
    if (token.kind === "end") throw new QueryError("queryEnd", token.at, text);
    throw new QueryError("queryUnexpected", token.at, text, text.slice(token.at, token.end));
  };
  const isWord = (word: string, ahead = 0) => {
    const token = peek(ahead);
    return token.kind === "word" && token.text.toLowerCase() === word;
  };
  /** Goes past what is wanted when it comes next. */
  const past = (found: boolean) => {
    if (found) index++;
    return found;
  };
  const word = (wanted: string) => past(isWord(wanted));
  const needWord = (wanted: string) => {
    if (!word(wanted)) fail();
  };
  const isSign = (sign: string, ahead = 0) => {
    const token = peek(ahead);
    return token.kind === "sign" && token.text === sign;
  };
  const sign = (wanted: string) => past(isSign(wanted));
  const needSign = (wanted: string) => {
    if (!sign(wanted)) fail();
  };
  const atMost = <T>(items: T[], max: number, what: string, at: number): T[] => {
    if (items.length > max) throw new QueryError("queryTooMany", at, text, what, max);
    return items;
  };
  const listOf = <T>(read: () => T): T[] => {
    const items = [read()];
    while (sign(",")) items.push(read());
    return items;
  };
  const name = (): string => {
    const token = next();
    if (token.kind !== "word" || RESERVED.has(token.text.toLowerCase())) return fail(token);
    return token.text;
  };
  const path = (): string[] => {
    const names = [name()];
    while (sign(".")) names.push(name());
    return names;
  };
  const column = (): Column => {
    const { at, text: first } = peek();
    const aggregate = AGGREGATES.find((item) => item === first.toUpperCase());
    if (!aggregate || !isSign("(", 1)) return { path: path(), at };
    index += 2;
    // COUNT(*) counts the records, as COUNT(id) does.
    const inside = aggregate === "COUNT" && sign("*") ? ["id"] : path();
    needSign(")");
    return { path: inside, aggregate, at };
  };
  const param = (token: Token) => {
    params.add(token.text);
    return { param: token.text };
  };
  const value = (): Value => {
    const token = next();
    if (token.kind === "text") return token.text;
    if (token.kind === "number") return token.value;
    if (token.kind === "param") return param(token);
    if (token.kind === "word" && /^(true|false)$/i.test(token.text))
      return token.text.toLowerCase() === "true";
    return fail(token);
  };
  const like = (): { value: Value; start: boolean; end: boolean } => {
    const token = next();
    if (token.kind === "param") return { value: param(token), start: false, end: false };
    if (token.kind !== "text") return fail(token);
    const start = token.text.startsWith("%");
    const end = token.text.length > 1 && token.text.endsWith("%");
    const inside = token.text.slice(start ? 1 : 0, end ? -1 : undefined);
    PARAM.lastIndex = 0;
    const asked = PARAM.exec(inside);
    if (asked && asked[0].length === inside.length)
      return { value: param({ ...token, text: asked[1] as string }), start, end };
    return { value: inside, start, end };
  };
  const test = (): Test => {
    const token = next();
    if (token.kind === "sign" && COMPARES.has(token.text)) {
      if (isWord("null") && (token.text === "=" || token.text === "!=")) {
        index++;
        return { op: token.text === "=" ? "is null" : "is not null" };
      }
      return { op: token.text as Compare, value: value() };
    }
    if (token.kind !== "word") return fail(token);
    const first = token.text.toLowerCase();
    if (first === "is") {
      const not = word("not");
      needWord("null");
      return { op: not ? "is not null" : "is null" };
    }
    const not = first === "not";
    const operator = not ? next() : token;
    switch (operator.kind === "word" && operator.text.toLowerCase()) {
      case "in": {
        const { at } = peek();
        needSign("(");
        const values = atMost(listOf(value), QUERY_LIMITS.values, "values", at);
        needSign(")");
        return { op: not ? "not in" : "in", values };
      }
      case "between": {
        const from = value();
        needWord("and");
        return { op: not ? "not between" : "between", from, to: value() };
      }
      case "like":
        return { op: not ? "not like" : "like", ...like() };
      default:
        return fail(operator);
    }
  };
  const single = (): Condition => {
    const { at } = peek();
    if (isSign("(")) {
      if (++depth > 20) throw new QueryError("queryTooMany", at, text, "depth", 20);
      index++;
      const inside = condition();
      needSign(")");
      depth--;
      return inside;
    }
    if (++criteria > QUERY_LIMITS.criteria)
      throw new QueryError("queryTooMany", at, text, "criteria", QUERY_LIMITS.criteria);
    return { path: path(), at, ...test() };
  };
  const joined = (separator: "and" | "or", read: () => Condition): Condition => {
    const items = [read()];
    while (word(separator)) items.push(read());
    if (items.length === 1) return items[0] as Condition;
    return separator === "and" ? { all: items } : { any: items };
  };
  const condition = (): Condition => joined("or", () => joined("and", single));
  const amount = (): number | { param: string } => {
    const token = next();
    if (token.kind === "param") return param(token);
    if (token.kind === "number" && Number.isInteger(token.value) && token.value >= 0)
      return token.value;
    return fail(token);
  };

  needWord("select");
  const columns = atMost(
    listOf(() => {
      const item = column();
      return word("as") ? { ...item, alias: name() } : item;
    }),
    QUERY_LIMITS.fields,
    "fields",
    0,
  );
  atMost(
    columns.filter(({ aggregate }) => aggregate),
    QUERY_LIMITS.aggregates,
    "aggregates",
    0,
  );
  needWord("from");
  const moduleAt = peek().at;
  const module = name();
  const where = word("where") ? condition() : undefined;
  let groupBy: Column[] = [];
  if (isWord("group")) {
    const { at } = next();
    needWord("by");
    groupBy = atMost(
      listOf((): Column => ({ at: peek().at, path: path() })),
      QUERY_LIMITS.groupBy,
      "groupBy",
      at,
    );
  }
  let orderBy: Query["orderBy"] = [];
  if (isWord("order")) {
    const { at } = next();
    needWord("by");
    orderBy = atMost(
      listOf(() => {
        const item = column();
        const order = word("desc") ? ("desc" as const) : ("asc" as const);
        if (order === "asc") word("asc");
        return { ...item, order };
      }),
      QUERY_LIMITS.orderBy,
      "orderBy",
      at,
    );
  }
  let limit: Query["limit"];
  let offset: Query["offset"];
  if (word("limit")) {
    limit = amount();
    // `LIMIT offset, rows`, as the reference writes it.
    if (sign(",")) [offset, limit] = [limit, amount()];
  }
  if (offset === undefined && word("offset")) offset = amount();
  if (peek().kind !== "end") fail();
  return {
    columns,
    module,
    moduleAt,
    ...(where ? { where } : {}),
    groupBy,
    orderBy,
    ...(limit === undefined ? {} : { limit }),
    ...(offset === undefined ? {} : { offset }),
    params: [...params],
  };
}

/** The name of a column in the answer. */
export const columnKey = ({ path, aggregate, alias }: Column): string =>
  alias ?? (aggregate ? `${aggregate}(${path.join(".")})` : path.join("."));

/** A text as the language writes it. */
export const quoted = (text: string): string =>
  `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
