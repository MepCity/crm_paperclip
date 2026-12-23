import type { FieldDefinition } from "../../records/contract";
import { isRuleWritable } from "../model";
import type { RuleCriteria } from "../pattern";
import { actionProblem, criteriaProblem } from "../validate";
import {
  CONNECTED_LIMITS,
  type ConnectedDefinition,
  type ConnectedTrigger,
  type FieldValueRow,
  fitsField,
  isConnectable,
  NOTIFY_KINDS,
  pointsTo,
} from "./model";

type Fields = ReadonlyMap<string, FieldDefinition>;
/** Null for a module that does not exist (any more). */
export type FieldsOf = (module: string) => Fields | null;

function rowProblem(
  { field: name, from }: FieldValueRow,
  target: Fields,
  source: Fields,
  sourceModule: string,
): string | null {
  const field = target.get(name);
  if (!field || !isConnectable(field)) return "field";
  if (from.kind === "record") return pointsTo(field, sourceModule) ? null : "field";
  if (from.kind === "field") {
    const other = source.get(from.field);
    return other && fitsField(field, other) ? null : "value";
  }
  // It is written without the rights of a person: a fixed lookup could name a record that whoever
  // publishes it may not see.
  if (!isRuleWritable(field)) return "field";
  return actionProblem({ kind: "field_update", field: name, value: from.value as string }, target);
}

/** Codes by place, as `modules.0.triggers.1.actions.2`; only what publishing needs. */
export function connectedProblems(
  definition: ConnectedDefinition,
  primary: string,
  fieldsOf: FieldsOf,
): Record<string, string[]> {
  const problems: Record<string, string[]> = {};
  const add = (path: string, code: string | null) => {
    if (code) problems[path] = [code];
  };
  const names = definition.modules.map(({ module }) => module);
  if (names[0] !== primary) add("modules.0", "primary");
  if (!definition.modules.some(({ triggers }) => triggers.length)) add("modules", "no_trigger");
  const ids = new Set<string>();
  const check = (trigger: ConnectedTrigger, module: string, fields: Fields, at: string) => {
    if (ids.has(trigger.id)) add(at, "invalid");
    ids.add(trigger.id);
    if (trigger.on === "field" && !fields.has(trigger.field ?? "")) add(`${at}.field`, "field");
    if (trigger.criteria)
      add(`${at}.criteria`, criteriaProblem(trigger.criteria as RuleCriteria, fields));
    trigger.others.forEach((other, index) => {
      const known = names.includes(other.module) && fieldsOf(other.module);
      add(
        `${at}.others.${index}`,
        known ? criteriaProblem(other.criteria as RuleCriteria, known) : "module",
      );
    });
    if (!trigger.actions.length) add(`${at}.actions`, "required");
    const count = { creates: 0, updates: 0, notifications: 0 };
    trigger.actions.forEach((action, index) => {
      const place = `${at}.actions.${index}`;
      if (action.kind === "create_record" || action.kind === "update_records") {
        const creating = action.kind === "create_record";
        count[creating ? "creates" : "updates"]++;
        const target = names.includes(action.module) ? fieldsOf(action.module) : null;
        if (!target) {
          add(place, "module");
          return;
        }
        const seen = new Set<string>();
        action.values.forEach((row, position) => {
          add(`${place}.values.${position}`, rowProblem(row, target, fields, module));
          if (seen.has(row.field)) add(`${place}.values.${position}`, "repeated");
          seen.add(row.field);
        });
        if (action.kind === "create_record") {
          for (const field of target.values())
            if (
              field.required &&
              isConnectable(field) &&
              field.dataType !== "ownerlookup" &&
              field.defaultValue === undefined &&
              !seen.has(field.apiName)
            )
              add(place, "missing_field");
          // A second primary record would be a process of its own.
          if (action.module === primary) add(place, "primary_record");
        } else if (action.target === "selected")
          add(
            `${place}.criteria`,
            action.criteria ? criteriaProblem(action.criteria as RuleCriteria, target) : "required",
          );
        else if (action.target === "current" && action.module !== module) add(place, "current");
      } else {
        count.notifications++;
        if (action.kind !== "saved" && !(NOTIFY_KINDS as readonly string[]).includes(action.kind))
          add(place, "invalid");
      }
    });
    for (const kind of ["creates", "updates", "notifications"] as const)
      if (count[kind] > CONNECTED_LIMITS[kind]) add(`${at}.actions`, `too_many_${kind}`);
  };
  definition.modules.forEach(({ module, triggers }, index) => {
    const at = `modules.${index}`;
    if (names.indexOf(module) !== index) add(at, "repeated");
    const fields = fieldsOf(module);
    if (!fields) {
      add(at, "module");
      return;
    }
    triggers.forEach((trigger, position) => {
      check(trigger, module, fields, `${at}.triggers.${position}`);
    });
  });
  return problems;
}
