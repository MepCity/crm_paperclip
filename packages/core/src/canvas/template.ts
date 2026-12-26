import { z } from "zod";
import type { Criteria, FieldDefinition } from "../records/contract";
import { criteriaFields } from "../records/validation-rules";
import {
  type CanvasDefinition,
  type CanvasPart,
  type CanvasStyle,
  childrenOf,
  FIELD_STATES,
  isContainer,
} from "./model";
import { PART_ID, styleSchema } from "./schema";

const id = z.string().regex(PART_ID);
const fieldName = z.string().min(1).max(100);
const sourceInfo = z.object({ label: z.string().max(200), dataType: z.string().max(40) }).strict();
type SourceField = Pick<FieldDefinition, "label" | "apiName"> & { dataType: string };
const spots = ["style", "labelStyle", "valueStyle", "titleStyle"] as const;
const styleSpots = [...spots, ...FIELD_STATES] as const;
export type TemplateStyleSpot = (typeof styleSpots)[number];
const styleKeys = Object.keys(styleSchema.shape) as (keyof CanvasStyle)[];
const delta = z
  .object({ set: styleSchema, unset: z.array(z.enum(styleKeys)).max(styleKeys.length) })
  .strict();
const override = z.partialRecord(z.enum(styleSpots), delta);
export const templateDraftSchema = z
  .object({
    fields: z.record(
      id,
      z
        .object({
          source: fieldName,
          target: fieldName.nullable(),
          sourceInfo: sourceInfo.optional(),
          sourceMissing: z.literal(true).optional(),
        })
        .strict(),
    ),
    styles: z.record(id, override),
    hidden: z.array(id).max(500),
  })
  .strict();
export type TemplateDraft = z.infer<typeof templateDraftSchema>;
export type TemplateStyleDelta = z.infer<typeof delta>;

/** An association has an empty stored object until somebody saves its mappings. */
const storedDraftSchema = z.union([
  templateDraftSchema,
  z.strictObject({}).transform((): TemplateDraft => ({ fields: {}, styles: {}, hidden: [] })),
]);

export function readStoredTemplateDraft(draft: unknown): TemplateDraft {
  return storedDraftSchema.parse(draft);
}

export const compatibleTemplateFields = (
  source: Pick<SourceField, "dataType">,
  target: FieldDefinition,
) => source.dataType === target.dataType;

function match(
  source: SourceField,
  targets: readonly FieldDefinition[],
  used: ReadonlySet<string>,
) {
  const available = targets.filter(
    (target) => !used.has(target.apiName) && compatibleTemplateFields(source, target),
  );
  const labels = available.filter(
    (target) => target.label.normalize() === source.label.normalize(),
  );
  return labels.length === 1 ? labels[0] : undefined;
}

/** Explicit decisions are reserved first. A stale decision is exposed as N/A. */
export function templateFieldMapping(
  definition: CanvasDefinition,
  source: readonly FieldDefinition[],
  target: readonly FieldDefinition[],
  previous: TemplateDraft["fields"],
  deletedSources: TemplateDraft["fields"] = previous,
): TemplateDraft["fields"] {
  const sourceByName = new Map(source.map((field) => [field.apiName, field]));
  const targetByName = new Map(target.map((field) => [field.apiName, field]));
  const used = new Set<string>();
  const fields: TemplateDraft["fields"] = {};
  const parts = Object.values(definition.nodes).filter((part) => part.type === "field");
  const entry = (source: string, to: string | null, from?: SourceField, deleted = false) => ({
    source,
    target: to,
    ...(from ? { sourceInfo: { label: from.label, dataType: from.dataType } } : {}),
    ...(deleted ? { sourceMissing: true as const } : {}),
  });
  for (const part of parts) {
    if (sourceByName.has(part.field)) continue;
    const previousEntry = deletedSources[part.id];
    const known = previousEntry?.source === part.field ? previousEntry.sourceInfo : undefined;
    const chosen = previous[part.id];
    const to = chosen?.sourceMissing && chosen.target ? targetByName.get(chosen.target) : undefined;
    const valid = known && to && !used.has(to.apiName) && compatibleTemplateFields(known, to);
    fields[part.id] = entry(
      part.field,
      valid ? to.apiName : null,
      known && { ...known, apiName: part.field },
      true,
    );
    if (valid) used.add(to.apiName);
  }
  for (const part of parts) {
    if (fields[part.id]) continue;
    const stored = previous[part.id];
    if (!stored) continue;
    const from = sourceByName.get(part.field);
    if (stored.source !== part.field) {
      fields[part.id] = entry(part.field, null, from);
      continue;
    }
    const to = stored.target ? targetByName.get(stored.target) : undefined;
    const valid = from && to && !used.has(to.apiName) && compatibleTemplateFields(from, to);
    fields[part.id] = entry(part.field, valid ? to.apiName : null, from);
    if (valid) used.add(to.apiName);
  }
  // Reserve exact API names across the whole design before considering any labels.
  for (const part of parts) {
    if (fields[part.id]) continue;
    const from = sourceByName.get(part.field);
    const to = targetByName.get(part.field);
    if (!from || !to || used.has(to.apiName) || !compatibleTemplateFields(from, to)) continue;
    fields[part.id] = entry(part.field, to.apiName, from);
    used.add(to.apiName);
  }
  const candidates = parts
    .filter((part) => !fields[part.id])
    .map((part) => {
      const from = sourceByName.get(part.field);
      return { part, from, match: from && match(from, target, used) };
    });
  const demand = new Map<string, number>();
  for (const { match } of candidates)
    if (match) demand.set(match.apiName, (demand.get(match.apiName) ?? 0) + 1);
  for (const { part, from, match } of candidates)
    fields[part.id] = entry(
      part.field,
      match && demand.get(match.apiName) === 1 ? match.apiName : null,
      from,
    );
  return fields;
}

const templateStyles = (part: CanvasPart) =>
  part as CanvasPart & Partial<Record<(typeof spots)[number], CanvasStyle>>;

export function templateStyle(part: CanvasPart, spot: TemplateStyleSpot): CanvasStyle {
  switch (spot) {
    case "style":
    case "labelStyle":
    case "valueStyle":
    case "titleStyle":
      return templateStyles(part)[spot] ?? {};
    default:
      return (part.type === "field" ? part.states?.[spot] : undefined) ?? {};
  }
}

export function templateStyleDelta(base: CanvasStyle, next: CanvasStyle): TemplateStyleDelta {
  const set: CanvasStyle = {};
  const unset: (keyof CanvasStyle)[] = [];
  for (const key of styleKeys) {
    if (JSON.stringify(base[key]) === JSON.stringify(next[key])) continue;
    if (next[key] === undefined) unset.push(key);
    else Object.assign(set, { [key]: next[key] });
  }
  return { set, unset };
}

export function applyTemplateStyles(part: CanvasPart, draft: TemplateDraft): CanvasPart {
  const styled = templateStyles({ ...part });
  for (const spot of spots) {
    const change = draft.styles[part.id]?.[spot];
    if (
      !change ||
      (spot !== "style" &&
        !(spot === "titleStyle"
          ? ["section", "column"].includes(part.type)
          : part.type === "field"))
    )
      continue;
    const result = { ...styled[spot], ...change.set };
    for (const key of change.unset) delete result[key];
    styled[spot] = result;
  }
  if (styled.type === "field") {
    for (const state of FIELD_STATES) {
      const change = draft.styles[part.id]?.[state];
      if (!change) continue;
      const result = { ...styled.states?.[state], ...change.set };
      for (const key of change.unset) delete result[key];
      styled.states = { ...styled.states, [state]: result };
    }
  }
  if (draft.hidden.includes(part.id)) styled.hidden = true;
  return styled;
}

function remapCriteria(criteria: Criteria, names: ReadonlyMap<string, string>): Criteria {
  if ("field" in criteria)
    return { ...criteria, field: names.get(criteria.field) ?? criteria.field };
  return { ...criteria, group: criteria.group.map((child) => remapCriteria(child, names)) };
}

/** Derives an ordinary form. A placement with no destination contributes no form input. */
export function mappedForm(
  definition: CanvasDefinition,
  draft: TemplateDraft,
  ruleFields: ReadonlyMap<string, string> = new Map(),
): CanvasDefinition {
  const nodes: Record<string, CanvasPart> = {};
  const names = new Map(ruleFields);
  const walk = (ids: readonly string[]): string[] =>
    ids.filter((id) => {
      const base = definition.nodes[id];
      if (!base) return false;
      const part = applyTemplateStyles(base, draft);
      if (part.type === "field") {
        const target = draft.fields[id]?.target;
        if (!target) {
          names.delete(part.field);
          return false;
        }
        names.set(part.field, target);
        nodes[id] = { ...part, field: target };
      } else {
        nodes[id] = isContainer(part) ? { ...part, children: walk(childrenOf(part)) } : part;
      }
      return true;
    });
  const root = walk(definition.root);
  return {
    ...definition,
    root,
    nodes,
    rules: definition.rules.flatMap((rule) => {
      const targets = rule.targets.filter((id) => nodes[id]);
      return targets.length && criteriaFields(rule.criteria).every((name) => names.has(name))
        ? [{ ...rule, targets, criteria: remapCriteria(rule.criteria, names) }]
        : [];
    }),
  };
}
