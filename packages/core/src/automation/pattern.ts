import type { Criteria } from "../records/contract";

/** One numbered condition row of a rule. */
export type ConditionRow = Extract<Criteria, { field: string }>;
/** Numbered rows and how they combine, for example `(1 and 2) or 3`. */
export interface RuleCriteria {
  rows: readonly ConditionRow[];
  pattern: string;
}

export class PatternError extends Error {
  override name = "PatternError";
  constructor(readonly reason: "syntax" | "unknown_row" | "unused_row" | "mixed") {
    super(reason);
  }
}

export const joinedPattern = (count: number, operator: "and" | "or"): string =>
  Array.from({ length: count }, (_, index) => String(index + 1)).join(` ${operator} `);

/**
 * Reads a pattern over numbered rows into a criteria tree. `and` and `or` may only be mixed with
 * brackets, so a pattern never depends on an unwritten precedence.
 */
export function criteriaFromPattern({ rows, pattern }: RuleCriteria): Criteria {
  const tokens = pattern.toLowerCase().match(/\d+|[a-z]+|\S/g) ?? [];
  const used = new Set<number>();
  let position = 0;
  const operand = (): Criteria => {
    const token = tokens[position++];
    if (token === "(") {
      const inner = expression();
      if (tokens[position++] !== ")") throw new PatternError("syntax");
      return inner;
    }
    if (!token || !/^\d+$/.test(token)) throw new PatternError("syntax");
    const row = rows[Number(token) - 1];
    if (!row) throw new PatternError("unknown_row");
    used.add(Number(token));
    return row;
  };
  const expression = (): Criteria => {
    const group = [operand()];
    let operator: "and" | "or" | undefined;
    while (tokens[position] === "and" || tokens[position] === "or") {
      const next = tokens[position++] as "and" | "or";
      if (operator && operator !== next) throw new PatternError("mixed");
      operator = next;
      group.push(operand());
    }
    return operator ? { groupOperator: operator, group } : (group[0] as Criteria);
  };
  const tree = expression();
  if (position !== tokens.length) throw new PatternError("syntax");
  if (used.size !== rows.length) throw new PatternError("unused_row");
  return tree;
}

/** The pattern after a row was removed: the remaining rows joined by the operator used so far. */
export function patternWithoutRow(pattern: string, remaining: number): string {
  const onlyOr = /\bor\b/i.test(pattern) && !/\band\b/i.test(pattern);
  return joinedPattern(remaining, onlyOr ? "or" : "and");
}

/** The pattern after a row was added at the end. */
export function patternWithRow(pattern: string, count: number): string {
  if (count === 1) return "1";
  const simple = !/[()]/.test(pattern);
  const operator = simple && /\bor\b/i.test(pattern) ? "or" : "and";
  return simple ? joinedPattern(count, operator) : `(${pattern}) and ${count}`;
}
