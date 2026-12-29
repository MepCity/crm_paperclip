import type { Criteria } from "@crm/core/records";
import { MAX_CRITERIA_GROUP_SIZE } from "@/lib/api/wire/codec";

/** One of the conditions, however many there are: a group takes a limited number, groups in it too. */
export function anyOf(conditions: readonly Criteria[]): Criteria {
  if (conditions.length <= MAX_CRITERIA_GROUP_SIZE)
    return { groupOperator: "or", group: [...conditions] };
  const parts: Criteria[] = [];
  for (let from = 0; from < conditions.length; from += MAX_CRITERIA_GROUP_SIZE)
    parts.push(anyOf(conditions.slice(from, from + MAX_CRITERIA_GROUP_SIZE)));
  return anyOf(parts);
}

export const anyOfIds = (ids: readonly string[]): Criteria =>
  anyOf(ids.map((value) => ({ field: "id", comparator: "equal", value })));
