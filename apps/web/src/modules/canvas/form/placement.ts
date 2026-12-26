import { type CanvasDefinition, type PartOf, walkParts } from "@crm/core/canvas/model";
import { type CanvasState, shownByRule } from "@crm/core/canvas/rules";
import type { FieldDefinition } from "@crm/core/records";

export function formPlacement(
  definition: CanvasDefinition,
  state: CanvasState,
  fields: readonly FieldDefinition[],
  isHidden: (name: string) => boolean,
  isRequired: (field: FieldDefinition) => boolean,
  errors: ReadonlySet<string>,
  recovered: ReadonlySet<string>,
) {
  const byName = new Map(fields.map((field) => [field.apiName, field]));
  const hidden = new Set(state.hidden);
  const shown = new Set(shownByRule(definition, state));
  const placed = new Set<string>();
  const hiddenPath = new Set<string>();
  const parents = new Map<string, string>();
  const reveal = new Map<string, string>();
  const expand = new Set<string>();
  let firstError: string | undefined;

  walkParts(definition, (part, parent) => {
    if (parent) parents.set(part.id, parent.id);
    if (part.type !== "field") return;
    if (!byName.has(part.field) || isHidden(part.field)) {
      hidden.add(part.id);
      return;
    }
    if (!firstError && errors.has(part.field)) {
      firstError = part.field;
      let id: string | undefined = part.id;
      while (id) {
        hidden.delete(id);
        shown.add(id);
        const holder = parents.get(id);
        const current = definition.nodes[id];
        if (current?.type === "tab" && holder) reveal.set(holder, id);
        if (current?.type === "section") expand.add(id);
        id = holder;
      }
    }
  });
  walkParts(definition, (part, parent) => {
    if (
      hidden.has(part.id) ||
      ("hidden" in part && part.hidden && !shown.has(part.id)) ||
      (parent && hiddenPath.has(parent.id))
    )
      hiddenPath.add(part.id);
    if (part.type === "field" && !hiddenPath.has(part.id)) placed.add(part.field);
  });
  const fallback = fields.filter(
    (field) =>
      !isHidden(field.apiName) &&
      !placed.has(field.apiName) &&
      ((!field.readOnly && isRequired(field)) ||
        errors.has(field.apiName) ||
        recovered.has(field.apiName)),
  );
  return { state: { ...state, hidden }, shown, placed, fallback, reveal, expand };
}

export type FormCanvasField = PartOf<"field">;
