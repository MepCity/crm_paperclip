import type { FieldDefinition, RecordData } from "../records/contract";
import { type CriteriaRuntime, matches } from "../records/fixture/query";
import { criteriaFields } from "../records/validation-rules";
import type { CanvasDefinition, CanvasStyle } from "./model";

export interface CanvasState {
  hidden: ReadonlySet<string>;
  styles: ReadonlyMap<string, CanvasStyle>;
}
export const PLAIN_STATE: CanvasState = { hidden: new Set(), styles: new Map() };

/**
 * What the rules make of the parts for one record. A part with "show" rules is hidden until one of
 * them applies; any "hide" rule that applies wins. Later style rules win over earlier ones.
 */
export function canvasState(
  definition: Pick<CanvasDefinition, "rules">,
  record: RecordData,
  runtime: CriteriaRuntime,
  fields: ReadonlyMap<string, FieldDefinition>,
): CanvasState {
  if (!definition.rules.length) return PLAIN_STATE;
  const shown = new Map<string, boolean>();
  const hidden = new Set<string>();
  const styles = new Map<string, CanvasStyle>();
  for (const { active, criteria, targets, effect } of definition.rules) {
    // A field nobody knows would match everything.
    if (!active || !criteriaFields(criteria).every((name) => fields.has(name))) continue;
    const applies = matches(record, criteria, runtime, fields);
    for (const target of targets) {
      if (effect.kind === "show") shown.set(target, applies || shown.get(target) === true);
      else if (applies && effect.kind === "hide") hidden.add(target);
      else if (applies && effect.kind === "style")
        styles.set(target, { ...styles.get(target), ...effect.style });
    }
  }
  for (const [target, isShown] of shown) if (!isShown) hidden.add(target);
  return { hidden, styles };
}

/** Parts a "show" rule brings back although they are hidden by themselves. */
export function shownByRule(
  definition: Pick<CanvasDefinition, "rules">,
  state: CanvasState,
): ReadonlySet<string> {
  return new Set(
    definition.rules.flatMap((rule) =>
      rule.active && rule.effect.kind === "show"
        ? rule.targets.filter((target) => !state.hidden.has(target))
        : [],
    ),
  );
}
