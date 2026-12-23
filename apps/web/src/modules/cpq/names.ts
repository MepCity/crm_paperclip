"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  type CpqModule,
  LINE_CRITERIA_FIELDS,
  LINES_FIELD,
  lineCriteriaFields,
  PRODUCT_PREFIX,
} from "@crm/core/records/cpq";
import { useMemo } from "react";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { type MetadataDisplayAdapter, useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

/** Each module has this one layout; its id is part of a rule, for the day there are more. */
export const layoutIdOf = (module: string) => `${module}:layout:default`;

export const linesLabel = (display: MetadataDisplayAdapter, module: CpqModule): string =>
  display.getFieldLabel(module, {
    apiName: LINES_FIELD[module],
    label: LINES_FIELD[module].replace("_", " "),
  });

/** The conditions of a line under names that say whether the line or its product is meant. */
export function useLineFields(products: readonly FieldDefinition[]): FieldDefinition[] {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return useMemo(
    () =>
      lineCriteriaFields(products).map((field) => {
        const own = LINE_CRITERIA_FIELDS.includes(field);
        const shown = own
          ? field
          : display.adaptField("Products", {
              ...field,
              apiName: field.apiName.slice(PRODUCT_PREFIX.length),
            });
        return {
          ...shown,
          apiName: field.apiName,
          custom: true,
          label: own
            ? t("cpq.lineLabel", { field: t(`cpq.line.${field.apiName}` as MessageKey) })
            : t("cpq.productLabel", { field: shown.label }),
        };
      }),
    [products, t, display],
  );
}
