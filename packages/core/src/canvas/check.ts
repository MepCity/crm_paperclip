import { isDeepStrictEqual } from "node:util";
import { errorText, ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import { validateCriteria } from "../records/fixture/query";
import { criteriaFields } from "../records/validation-rules";
import {
  CANVAS_LIMITS,
  type CanvasDefinition,
  type CanvasPlace,
  type EditorDefinition,
  isFormCanvas,
  isSealedRule,
  type TreeProblem,
  treeProblem,
  walkParts,
} from "./model";
import { editorSchema } from "./schema";

const refuse = (key: string, text: string, values?: Record<string, string | number>) =>
  new ValidationError({ definition: [errorText(key, text, values)] }, errorText(key, text, values));

const TREE: Readonly<Record<TreeProblem, readonly [string, string]>> = {
  missing: ["canvasBroken", "The design is not complete: a part is missing."],
  twice: ["canvasBroken", "The design is not complete: a part is missing."],
  loose: ["canvasBroken", "The design is not complete: a part is missing."],
  nesting: ["canvasNesting", "A part lies where it cannot lie."],
  depth: ["canvasDepth", "The parts are nested too deeply."],
};

/** Reads a design somebody sent. Nothing outside the schema passes. */
export function parseEditorDefinition(
  input: unknown,
  place: Pick<CanvasPlace, "kind" | "listStyle">,
): EditorDefinition {
  const nodes = (input as { nodes?: unknown } | null)?.nodes;
  if (nodes && typeof nodes === "object" && Object.keys(nodes).length > CANVAS_LIMITS.parts)
    throw refuse("canvasParts", `A design can have at most ${CANVAS_LIMITS.parts} parts.`, {
      max: CANVAS_LIMITS.parts,
    });
  const parsed = editorSchema.safeParse(input);
  if (!parsed.success) throw refuse("canvasInvalid", "This is not a valid design.");
  const definition = parsed.data as unknown as EditorDefinition;
  if (Buffer.byteLength(JSON.stringify(definition)) > CANVAS_LIMITS.bytes)
    throw refuse("canvasSize", "The design is too large.");
  const problem = treeProblem(definition, place);
  if (problem) throw refuse(...TREE[problem]);
  if ((place.kind === "print") !== Boolean(definition.page.print))
    throw refuse("canvasInvalid", "This is not a valid design.");
  const formFields = new Set<string>();
  if (place.kind === "home" && definition.rules.length)
    throw refuse("canvasInvalid", "This is not a valid design.");
  for (const part of Object.values(definition.nodes)) {
    if (
      place.kind !== "home" &&
      ((part.type === "image" && (part.source !== undefined || part.alt !== undefined)) ||
        (part.type === "button" && part.href !== undefined))
    )
      throw refuse("canvasInvalid", "This is not a valid design.");
    if (part.type !== "field") continue;
    if (part.states && !isFormCanvas(place.kind))
      throw refuse("canvasInvalid", "This is not a valid design.");
    if (isFormCanvas(place.kind) && formFields.has(part.field))
      throw refuse("canvasInvalid", "This is not a valid design.");
    formFields.add(part.field);
  }
  const rules = new Set(definition.rules.map((rule) => rule.id));
  if (rules.size !== definition.rules.length)
    throw refuse("canvasInvalid", "This is not a valid design.");
  for (const rule of definition.rules)
    if (
      !isSealedRule(rule) &&
      !rule.targets.every((target) => Object.hasOwn(definition.nodes, target))
    )
      throw refuse("canvasInvalid", "This is not a valid design.");
  return definition;
}

/**
 * New references must exist. What the stored design already names may stay although it is gone, so
 * that a removed field does not keep anybody from saving.
 */
export function assertReferences(
  definition: CanvasDefinition,
  stored: CanvasDefinition | null,
  fields: ReadonlyMap<string, FieldDefinition>,
): void {
  const kept = new Set(
    Object.values(stored?.nodes ?? {}).flatMap((part) =>
      part.type === "field" ? [part.field] : [],
    ),
  );
  for (const part of Object.values(definition.nodes))
    if (part.type === "field" && !fields.has(part.field) && !kept.has(part.field))
      throw refuse("canvasField", "A field in the design does not exist.");
  for (const rule of definition.rules) {
    if (criteriaFields(rule.criteria).some((name) => fields.get(name)?.masked))
      throw refuse("canvasRuleMasked", `The rule "${rule.name}" decides by a masked field.`, {
        name: rule.name,
      });
    const old = stored?.rules.find((candidate) => candidate.id === rule.id);
    if (old && isDeepStrictEqual(old.criteria, rule.criteria)) continue;
    try {
      if (!criteriaFields(rule.criteria).every((name) => fields.has(name))) throw new Error();
      validateCriteria(rule.criteria, fields);
    } catch {
      throw refuse("canvasRule", `The condition of the rule "${rule.name}" is not valid.`, {
        name: rule.name,
      });
    }
  }
}

/** Required editable fields must be reachable in the published form. */
export function assertRequiredFormFields(
  definition: CanvasDefinition,
  fields: readonly FieldDefinition[],
  readable?: ReadonlySet<string>,
  module?: string,
): void {
  const placed = new Set<string>();
  const hidden = new Set<string>();
  walkParts(definition, (part, parent) => {
    if (("hidden" in part && part.hidden) || (parent && hidden.has(parent.id))) {
      hidden.add(part.id);
      return;
    }
    if (part.type === "field") placed.add(part.field);
  });
  const missing = fields.filter(
    (field) => field.required && !field.readOnly && !placed.has(field.apiName),
  );
  if (missing.length) {
    const names = missing
      .filter(({ apiName }) => !readable || readable.has(apiName))
      .map((field) => field.label)
      .join(", ");
    if (module)
      throw names
        ? refuse("canvasTemplateRequired", `${module}: place the required fields ${names}.`, {
            module,
            fields: names,
          })
        : refuse("canvasTemplateRequiredHidden", `${module}: required fields are missing.`, {
            module,
          });
    if (names)
      throw refuse("canvasRequired", `Place the required fields: ${names}.`, { fields: names });
    throw refuse("canvasRequiredHidden", "Some required fields are missing from the design.");
  }
}
