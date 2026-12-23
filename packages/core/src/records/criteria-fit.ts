import { ValidationError } from "../errors";
import type { Criteria, FieldDefinition } from "./contract";
import { validateCriteria, withLineItemFilterFields } from "./fixture/query";

/** Whether criteria use only these fields, each with a comparator and value it can have. */
export function criteriaFit(criteria: Criteria, fields: readonly FieldDefinition[]): boolean {
  try {
    validateCriteria(
      criteria,
      withLineItemFilterFields(new Map(fields.map((field) => [field.apiName, field]))),
    );
    return true;
  } catch (error) {
    if (error instanceof ValidationError) return false;
    throw error;
  }
}
