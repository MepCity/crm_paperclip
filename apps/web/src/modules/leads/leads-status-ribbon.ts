import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { StatusRibbonProps } from "@/components/records/detail/status-ribbon";
import type { PicklistGroup, PicklistOption } from "@/components/ui/picklist-menu";
import { type CrmTranslate, englishCrm } from "./crm-i18n";

/** Interim: terminal groups are not on module metadata; matches observed board captures. */
const LEADS_TERMINAL_STATUS_GROUPS: readonly {
  categoryLabel: string;
  storedValues: readonly string[];
}[] = [
  { categoryLabel: "Junk", storedValues: ["Junk Lead"] },
  { categoryLabel: "Not Qualified", storedValues: ["Not Qualified"] },
];

export function buildLeadsStatusRibbonLabels(t: CrmTranslate): StatusRibbonProps["labels"] {
  return {
    ribbon: t("crm.leads.statusRibbon.ribbon"),
    stageMenu: t("crm.leads.statusRibbon.stageMenu"),
    terminalMenu: t("crm.leads.statusRibbon.terminalMenu"),
    search: t("crm.leads.statusRibbon.search"),
    searchPlaceholder: t("crm.leads.statusRibbon.searchPlaceholder"),
    empty: t("crm.leads.statusRibbon.empty"),
    scrollPrevious: t("crm.leads.statusRibbon.scrollPrevious"),
    scrollNext: t("crm.leads.statusRibbon.scrollNext"),
  };
}

export const LEADS_STATUS_RIBBON_LABELS: StatusRibbonProps["labels"] =
  buildLeadsStatusRibbonLabels(englishCrm);

export function readLeadStatusValue(value: FieldValue | undefined): string | null {
  if (typeof value !== "string" || value.length === 0 || value === "-None-") return null;
  return value;
}

export function buildLeadStatusStages(
  field: FieldDefinition | undefined,
  t: CrmTranslate = englishCrm,
): readonly PicklistOption[] {
  const stages: PicklistOption[] = [{ value: null, label: t("records.form.multiselectNone") }];
  for (const option of field?.picklist ?? []) {
    if (option.storedValue === "-None-") continue;
    stages.push({ value: option.storedValue, label: option.displayValue });
  }
  return stages;
}

export function buildLeadStatusTerminalGroups(
  stages: readonly PicklistOption[],
): readonly PicklistGroup[] {
  const byValue = new Map(
    stages.filter((stage) => stage.value !== null).map((stage) => [stage.value, stage]),
  );
  return LEADS_TERMINAL_STATUS_GROUPS.flatMap((group) => {
    const options = group.storedValues.flatMap((stored) => {
      const stage = byValue.get(stored);
      return stage ? [stage] : [];
    });
    return options.length ? [{ label: group.categoryLabel, options }] : [];
  });
}
