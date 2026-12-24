"use client";

import type { PlanChoices } from "@crm/core/incentives";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

/** The label of a field of a module, also of one behind a deal: `Deal Name › Partner Company`. */
export function usePathName(choices: PlanChoices) {
  const display = useMetadataDisplayAdapter();
  const labelOf = (module: string, name: string) => {
    const field = choices.modules
      .find((one) => one.module === module)
      ?.fields.find(({ apiName }) => apiName === name);
    return field ? display.adaptField(module, field).label : name;
  };
  return (module: string, path: string) => {
    const [field = "", through] = path.split(".");
    return [labelOf(module, field), ...(through ? [labelOf("Deals", through)] : [])].join(" › ");
  };
}
