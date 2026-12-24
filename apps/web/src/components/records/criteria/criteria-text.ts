"use client";

import {
  type Comparator,
  type Criteria,
  criteriaPattern,
  criteriaRows,
  type FieldDefinition,
} from "@crm/core/records";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { isCriteriaToken, isDayField, needsNoValue, relativeDayName } from "./criteria-draft";

/** Conditions as text: one line each, and how they combine when that is not simply "and". */
export function useCriteriaText(
  module: string,
  fields: readonly FieldDefinition[],
  /** Names of people by their id. */
  names: Readonly<Record<string, string>>,
): (criteria: Criteria) => string[] {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const valueText = (field: FieldDefinition | undefined, value: unknown): string => {
    if (Array.isArray(value)) return value.map((part) => valueText(field, part)).join(" – ");
    if (isCriteriaToken(value)) {
      const day = relativeDayName(value);
      return day
        ? t(`criteria.days.${day}` as MessageKey)
        : value.token === "CURRENTUSER"
          ? t("criteria.currentUser")
          : t("criteria.keptValue");
    }
    if (typeof value === "boolean") return t(value ? "criteria.yes" : "criteria.no");
    if (typeof value === "object" && value !== null)
      return "name" in value && typeof value.name === "string" ? value.name : "";
    if (value === null || value === undefined) return "";
    if (field?.dataType === "ownerlookup") return names[String(value)] ?? String(value);
    const option = field?.picklist?.find(({ storedValue }) => storedValue === value);
    return field && option
      ? display.getPicklistOptionLabel(module, field.apiName, option, field.globalSet)
      : String(value);
  };
  return (criteria) => {
    const rows = criteriaRows(criteria);
    const lines = rows.map((row, index) => {
      const field = fields.find(({ apiName }) => apiName === row.field);
      const day = field && isDayField(field);
      const operator = (comparator: Comparator) =>
        t(
          (day && ["less_than", "greater_than", "equal"].includes(comparator)
            ? `criteria.dayOperators.${comparator}`
            : `criteria.operators.${comparator}`) as MessageKey,
        );
      const text = [
        field ? display.getFieldLabel(module, field) : row.field,
        operator(row.comparator),
        needsNoValue(row.comparator) ? "" : valueText(field, row.value),
      ]
        .filter(Boolean)
        .join(" ");
      return rows.length > 1 ? `${index + 1}. ${text}` : text;
    });
    const pattern = criteriaPattern(criteria);
    return pattern.includes(" or ") ? [...lines, pattern] : lines;
  };
}
