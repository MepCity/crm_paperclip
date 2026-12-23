"use client";

import type { FieldValue, ModuleApiName } from "@crm/core/records";
import { useMemo } from "react";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModuleProjection } from "./hooks";

/**
 * What a picklist value of a module is called, for screens that show a value without its field.
 * Until the module is known, or without a field, a value is shown as it is stored.
 */
export function useValueText(
  module: ModuleApiName,
  options?: { enabled?: boolean },
): (field: string, value: FieldValue | undefined) => string {
  const { data } = useModuleProjection(module, options);
  const display = useMetadataDisplayAdapter();
  return useMemo(
    () => (field, value) => {
      if (typeof value !== "string") return "";
      const option = data?.fields
        .find(({ apiName }) => apiName === field)
        ?.picklist?.find(({ storedValue }) => storedValue === value);
      return option ? display.getPicklistOptionLabel(module, field, option) : value;
    },
    [data, display, module],
  );
}
