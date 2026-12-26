import { actionProblem, criteriaProblem, finish, parse } from "../automation/validate";
import { errorText, ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import {
  type BlueprintDefinition,
  type CreateBlueprintInput,
  createSchema,
  definitionSchema,
  isDuringField,
  isProcessField,
  processStates,
} from "./model";

export function parseNewBlueprint(
  input: unknown,
  fields: readonly FieldDefinition[],
): CreateBlueprintInput {
  const blueprint = parse(createSchema, input);
  const problems: Record<string, string[]> = {};
  const field = fields.find(({ apiName }) => apiName === blueprint.field);
  if (!field || !isProcessField(field)) problems.field = ["field"];
  const byName = new Map(fields.map((item) => [item.apiName, item]));
  const criteria = blueprint.criteria && criteriaProblem(blueprint.criteria, byName);
  if (criteria) problems.criteria = [criteria];
  finish(problems);
  return blueprint;
}

/** Reads a definition; a draft may be unfinished, so only its form is checked. */
export function parseDefinition(input: unknown): BlueprintDefinition {
  const definition = parse(definitionSchema, input);
  const problems: Record<string, string[]> = {};
  const repeated = (items: readonly string[]) => new Set(items).size !== items.length;
  if (repeated(definition.states.map(({ value }) => value))) problems.states = ["invalid"];
  if (repeated(definition.transitions.map(({ id }) => id))) problems.transitions = ["invalid"];
  definition.transitions.forEach(({ during }, index) => {
    if (repeated(during.map(({ id }) => id))) problems[`transitions.${index}.during`] = ["invalid"];
    if (during.filter(({ kind }) => kind === "widget").length > 1)
      problems[`transitions.${index}.during`] = ["widget_limit"];
  });
  finish(problems);
  return definition;
}

/** Everything that would leave a record without a way on, or ask for what the module lacks. */
export function assertPublishable(
  definition: BlueprintDefinition,
  processField: string,
  moduleFields: readonly FieldDefinition[],
): void {
  const fields = new Map(moduleFields.map((field) => [field.apiName, field]));
  const field = fields.get(processField);
  if (!field || !isProcessField(field))
    throw new ValidationError({
      field: [errorText("blueprintFieldGone", "The field of this blueprint cannot be used.")],
    });
  const problems: Record<string, string[]> = {};
  const add = (path: string, code: string | null) => {
    if (code) problems[path] ??= [code];
  };
  const known = new Set(processStates(field).map(({ value }) => value));
  const states = new Set(definition.states.map(({ value }) => value));
  definition.states.forEach(({ value }, index) => {
    if (!known.has(value)) add(`states.${index}`, "state_gone");
  });
  if (!definition.transitions.length) add("transitions", "required");
  if (definition.criteria) add("criteria", criteriaProblem(definition.criteria, fields));
  definition.transitions.forEach((transition, index) => {
    const at = `transitions.${index}`;
    if (!states.has(transition.to)) add(`${at}.to`, "state");
    else if (transition.to === "" && field.required) add(`${at}.to`, "required_state");
    if (!transition.fromAll && !transition.from.length) add(`${at}.from`, "state");
    if (transition.from.some((value) => !states.has(value))) add(`${at}.from`, "state");
    if (!transition.common && (transition.fromAll || transition.from.length > 1))
      add(`${at}.from`, "common");
    if (!transition.before.owners.length) add(`${at}.owners`, "required");
    if (transition.before.criteria)
      add(`${at}.criteria`, criteriaProblem(transition.before.criteria, fields));
    const asked = new Set<string>();
    transition.during.forEach((item, position) => {
      if (item.kind !== "field") return;
      const path = `${at}.during.${position}`;
      const definitionOf = fields.get(item.field);
      if (!definitionOf || !isDuringField(definitionOf, processField)) add(path, "field");
      if (asked.has(item.field)) add(path, "repeated");
      asked.add(item.field);
      if (!item.validation) return;
      if (item.validation.criteria.rows.some((row) => row.field !== item.field)) add(path, "field");
      add(path, criteriaProblem(item.validation.criteria, fields));
    });
    transition.after.forEach((action, position) => {
      // Nobody is named there with whose rights a function would run.
      if (action.kind === "function") add(`${at}.after.${position}`, "function");
      if (action.kind === "circuit") add(`${at}.after.${position}`, "circuit");
      add(`${at}.after.${position}`, actionProblem(action, fields));
    });
  });
  finish(problems);
}
