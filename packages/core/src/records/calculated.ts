import type { FieldDefinition, FieldValue } from "./contract";
import {
  type CompiledFormula,
  compileFormula,
  FormulaError,
  MAX_REFRESHING_FORMULAS,
} from "./formula";
import { systemCalculations } from "./system-calculations";

export interface Calculation {
  field: FieldDefinition;
  formula: CompiledFormula;
}

/** Formulas of a module, each after the ones it uses. Throws the `FormulaError` of a bad one. */
export function orderedFormulas(
  fields: readonly FieldDefinition[],
  module: string,
  failed?: (field: FieldDefinition, error: FormulaError) => void,
): readonly Calculation[] {
  const compiled = new Map<string, Calculation>();
  const attempt = (field: FieldDefinition, work: () => void) => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof FormulaError) || !failed) throw error;
      failed(field, error);
    }
  };
  for (const field of fields) {
    const { formula } = field;
    if (formula)
      attempt(field, () =>
        compiled.set(field.apiName, {
          field,
          formula: compileFormula(field, formula, fields, module),
        }),
      );
  }
  const ordered: Calculation[] = [];
  const state = new Map<string, "open" | "done">();
  const visit = (entry: Calculation) => {
    const { apiName, label } = entry.field;
    if (state.get(apiName) === "done") return;
    if (state.get(apiName) === "open") throw new FormulaError("formulaCycle", { field: label });
    state.set(apiName, "open");
    for (const name of entry.formula.uses) {
      const used = compiled.get(name);
      if (used) visit(used);
    }
    state.set(apiName, "done");
    ordered.push(entry);
  };
  for (const entry of compiled.values()) attempt(entry.field, () => visit(entry));
  return ordered;
}

/** At most a few formulas of a module may change by the clock alone. */
export function assertRefreshLimit(fields: readonly FieldDefinition[]): void {
  if (fields.filter((field) => field.formula?.autoRefresh).length > MAX_REFRESHING_FORMULAS)
    throw new FormulaError("formulaRefreshLimit", { max: String(MAX_REFRESHING_FORMULAS) });
}

const known = new WeakMap<readonly FieldDefinition[], readonly Calculation[]>();
/** The formulas of stored definitions, prepared once. One that cannot be read stays empty. */
export function formulasOf(
  fields: readonly FieldDefinition[],
  module: string,
): readonly Calculation[] {
  const cached = known.get(fields);
  if (cached) return cached;
  const result = fields.some((field) => field.formula)
    ? orderedFormulas(fields, module, () => {})
    : [];
  known.set(fields, result);
  return result;
}

/** Hidden fields and the formulas that would tell something about them. */
export function hiddenWithFormulas(
  hidden: ReadonlySet<string>,
  fields: readonly FieldDefinition[],
  module: string,
): ReadonlySet<string> {
  if (!hidden.size) return hidden;
  const all = new Set(hidden);
  for (const [name, { uses }] of Object.entries(systemCalculations(module)))
    if (uses.some((used) => all.has(used))) all.add(name);
  // Each formula comes after the ones it uses, so one pass reaches all of them.
  for (const { field, formula } of formulasOf(fields, module))
    if ([...formula.uses].some((name) => all.has(name))) all.add(field.apiName);
  return all.size === hidden.size ? hidden : all;
}

/** The record with its formulas worked out from the values given. */
export function withFormulas(
  fields: Readonly<Record<string, FieldValue>>,
  formulas: readonly Calculation[],
  options: { now: number; timeZone: string; skip?: ReadonlySet<string> },
): Record<string, FieldValue> {
  const result = { ...fields };
  for (const { field, formula } of formulas)
    if (!options.skip?.has(field.apiName)) result[field.apiName] = formula.value(result, options);
  return result;
}
