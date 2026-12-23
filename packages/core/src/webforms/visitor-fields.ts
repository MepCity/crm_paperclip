import type { FieldValue } from "../records/contract";
import { type VisitorChoices, visitorChoices } from "../records/visitor-choices";
import type { EligibleField, WebformField } from "./types";

export interface VisitorField extends WebformField {
  dataType: string;
  /** The field's own label; the form may show another one. */
  stockLabel: string;
  choices?: VisitorChoices;
}

/**
 * The fields a visitor fills in. Hidden fields, their defaults and fields deleted after the form
 * was published stay on the server.
 */
export function visitorFields(
  fields: readonly WebformField[],
  eligible: readonly EligibleField[],
): VisitorField[] {
  const known = new Map(eligible.map((field) => [field.apiName, field]));
  const asked = new Set(fields.filter((field) => !field.hidden).map((field) => field.fieldApiName));
  // What the record gets without the visitor: the form's hidden defaults over the fields' own.
  const values: Record<string, FieldValue | undefined> = {
    ...Object.fromEntries(eligible.map((field) => [field.apiName, field.defaultValue])),
    ...Object.fromEntries(
      fields.flatMap((field) =>
        field.hidden && field.defaultValue
          ? [[field.fieldApiName, field.defaultValue as FieldValue]]
          : [],
      ),
    ),
  };
  return fields.flatMap((field) => {
    const definition = known.get(field.fieldApiName);
    if (field.hidden || !definition) return [];
    const { apiName, label, dataType, picklistOptions, dependsOn } = definition;
    return [
      {
        ...field,
        dataType,
        stockLabel: label,
        ...(picklistOptions?.length
          ? {
              choices: visitorChoices(
                { apiName, picklist: picklistOptions },
                dependsOn,
                asked,
                values,
              ),
            }
          : {}),
      },
    ];
  });
}
