import { type FieldDefinition, isCalculated } from "./contract";
import { isMultiLookup } from "./multi-lookup";

const TEXT = new Set(["text", "textarea", "email", "phone", "website", "bigint", "autonumber"]);
const PLAIN_TEXT = new Set(["text", "textarea"]);
const NUMBERS = new Set(["integer", "currency", "double"]);

/** Whether a lead value can be copied into the target field at conversion without a change. */
export function conversionFits(source: FieldDefinition, target: FieldDefinition): boolean {
  const { dataType: from } = source;
  const { dataType: to } = target;
  // The lead holds no value of its own for a calculated field.
  if (isCalculated(source) || isCalculated(target)) return false;
  if (isMultiLookup(source) && isMultiLookup(target))
    return source.lookup?.module === target.lookup?.module;
  if (target.acceptsJsonArray || source.acceptsJsonArray)
    return (
      from === "multiselectpicklist" && to === "multiselectpicklist" && optionsFit(source, target)
    );
  if (from === "picklist" && to === "picklist") return optionsFit(source, target);
  if (from === "picklist") return PLAIN_TEXT.has(to);
  if (from === "lookup" && to === "lookup")
    return !source.lookup?.modules && source.lookup?.module === target.lookup?.module;
  if (NUMBERS.has(from)) return NUMBERS.has(to) && (to !== "integer" || from === "integer");
  if (from === to) return true;
  return TEXT.has(from) && PLAIN_TEXT.has(to);
}

function optionsFit(source: FieldDefinition, target: FieldDefinition): boolean {
  const offered = new Set(target.picklist?.map((option) => option.storedValue));
  return (source.picklist ?? []).every((option) => offered.has(option.storedValue));
}
