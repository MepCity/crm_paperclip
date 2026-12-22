import { zonedDay } from "../format";
import type { FieldDefinition, FieldValue } from "./contract";

/** A date field whose default is the day the record is created. */
export const TODAY_DEFAULT = `\${TODAY}`;
/** A date-time field whose default is the moment the record is created. */
export const NOW_DEFAULT = `\${CURRENTTIME}`;

/** The stored value a new record starts with; date tokens are read in the organization's zone. */
export function fieldDefaultValue(
  field: Pick<FieldDefinition, "defaultValue">,
  now: Date,
  timeZone: string,
): FieldValue {
  const value = field.defaultValue ?? null;
  if (value === TODAY_DEFAULT) return zonedDay(now, timeZone);
  if (value === NOW_DEFAULT) return now.toISOString();
  return structuredClone(value);
}
