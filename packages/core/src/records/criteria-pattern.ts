import type { Criteria } from "./contract";

export type CriteriaRow = Extract<Criteria, { field: string }>;
export type CriteriaGroupOperator = "and" | "or";
export type PatternProblem = "syntax" | "unknown_row" | "unused_row";

export class CriteriaPatternError extends Error {
  override name = "CriteriaPatternError";
  constructor(readonly reason: PatternProblem) {
    super(reason);
  }
}

/** The numbered rows of a criteria tree, in reading order. */
export function criteriaRows(criteria: Criteria | null): CriteriaRow[] {
  if (!criteria) return [];
  return "group" in criteria ? criteria.group.flatMap(criteriaRows) : [criteria];
}

/** How the rows of `criteriaRows` combine, for example `((1 and 2) or 3)`; empty without rows. */
export function criteriaPattern(criteria: Criteria | null): string {
  let next = 1;
  const text = (node: Criteria): string => {
    if (!("group" in node)) return String(next++);
    const parts = node.group.map(text).filter(Boolean);
    return parts.length > 1 ? `(${parts.join(` ${node.groupOperator} `)})` : (parts[0] ?? "");
  };
  return criteria ? text(criteria) : "";
}

export const joinedPattern = (count: number, operator: CriteriaGroupOperator): string =>
  Array.from({ length: count }, (_, index) => String(index + 1)).join(` ${operator} `);

/**
 * Combines numbered rows. Mixed operators have no precedence: they are read from left to right,
 * so `1 or 2 and 3` is `((1 or 2) and 3)`, as in the reference.
 */
export function criteriaFromPattern(rows: readonly CriteriaRow[], pattern: string): Criteria {
  const tokens = pattern.toLowerCase().match(/\d+|[a-z]+|\S/g) ?? [];
  const used = new Set<number>();
  let position = 0;
  const operand = (): Criteria => {
    const token = tokens[position++];
    if (token === "(") {
      const inner = expression();
      if (tokens[position++] !== ")") throw new CriteriaPatternError("syntax");
      return inner;
    }
    if (!token || !/^\d+$/.test(token)) throw new CriteriaPatternError("syntax");
    const row = rows[Number(token) - 1];
    if (!row) throw new CriteriaPatternError("unknown_row");
    used.add(Number(token));
    return row;
  };
  const expression = (): Criteria => {
    let tree = operand();
    let joined: CriteriaGroupOperator | undefined;
    while (tokens[position] === "and" || tokens[position] === "or") {
      const operator = tokens[position++] as CriteriaGroupOperator;
      const right = operand();
      tree =
        joined === operator && "group" in tree
          ? { groupOperator: operator, group: [...tree.group, right] }
          : { groupOperator: operator, group: [tree, right] };
      joined = operator;
    }
    return tree;
  };
  const tree = expression();
  if (position !== tokens.length) throw new CriteriaPatternError("syntax");
  if (used.size !== rows.length) throw new CriteriaPatternError("unused_row");
  return tree;
}
