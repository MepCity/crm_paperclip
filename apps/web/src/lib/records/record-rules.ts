import type { FieldValue, ModuleMetadata } from "@crm/core/records";
import { brokenRules, ruleFields } from "@crm/core/records/validation-rules";

export interface RuleContext {
  userId: string;
  timeZone: string;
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
  { userId, timeZone }: RuleContext,
): Record<string, string> {
  const rules = (metadata.validationRules ?? []).filter((rule) =>
    ruleFields(rule).every((name) => written.has(name)),
  );
  const messages: Record<string, string> = {};
  for (const { field, message } of brokenRules(
    rules,
    { id: "", fields: after },
    before && { id: "", fields: before },
    { userId, timeZone, now: new Date() },
    new Map(metadata.fields.map((field) => [field.apiName, field])),
  ))
    messages[field] = messages[field] ? `${messages[field]} ${message}` : message;
  return messages;
}
