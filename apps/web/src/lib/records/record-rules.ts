import type { FiscalYearSettings } from "@crm/core/format";
import type { FieldDefinition, FieldValue, ModuleMetadata } from "@crm/core/records";
import { type LayoutState, layoutState } from "@crm/core/records/layout-rules";
import { brokenRules, ruleFields } from "@crm/core/records/validation-rules";

export interface RuleContext {
  userId: string;
  timeZone: string;
  fiscalYear?: FiscalYearSettings | undefined;
}

/**
 * Messages of the validation rules a form would break, by field. Only rules whose fields the form
 * writes itself are answered here; the server knows the others and checks all of them again.
 */
export function ruleMessages(
  metadata: Pick<ModuleMetadata, "validationRules" | "fields">,
  written: ReadonlySet<string>,
  after: Readonly<Record<string, FieldValue>>,
  before: Readonly<Record<string, FieldValue>> | undefined,
  { userId, timeZone, fiscalYear }: RuleContext,
): Record<string, string> {
  const rules = (metadata.validationRules ?? []).filter((rule) =>
    ruleFields(rule).every((name) => written.has(name)),
  );
  const messages: Record<string, string> = {};
  for (const { field, message } of brokenRules(
    rules,
    { id: "", fields: after },
    before && { id: "", fields: before },
    { userId, timeZone, ...(fiscalYear ? { fiscalYear } : {}), now: new Date(), stored: true },
    new Map(metadata.fields.map((field) => [field.apiName, field])),
  ))
    messages[field] = messages[field] ? `${messages[field]} ${message}` : message;
  return messages;
}

const NOTHING: LayoutState = { hidden: new Set(), required: new Set() };

/** What the layout rules hide and require for these values. */
export function recordLayoutState(
  metadata: Pick<ModuleMetadata, "layoutRules" | "fields">,
  values: Readonly<Record<string, FieldValue>>,
  { userId, timeZone, fiscalYear }: RuleContext,
): LayoutState {
  if (!metadata.layoutRules?.length) return NOTHING;
  return layoutState(
    metadata.layoutRules,
    { id: "", fields: values },
    { userId, timeZone, ...(fiscalYear ? { fiscalYear } : {}), now: new Date(), stored: true },
    new Map(metadata.fields.map((field) => [field.apiName, field])),
  );
}

/**
 * The fields a refused write has to be completed with, when the layout rules are what asks for
 * them, or when they were emptied because they do not fit their parent field any more; null for
 * every other refusal.
 */
export function askedFields(
  metadata: Pick<ModuleMetadata, "layoutRules" | "fieldDependencies" | "fields">,
  refused: readonly string[],
): readonly FieldDefinition[] | null {
  const askable = new Set([
    ...(metadata.layoutRules ?? []).flatMap((rule) =>
      rule.conditions.flatMap((condition) => condition.requireFields),
    ),
    ...(metadata.fieldDependencies ?? []).map(({ child }) => child),
  ]);
  if (!refused.length || !refused.every((name) => askable.has(name))) return null;
  return metadata.fields.filter((field) => refused.includes(field.apiName));
}
