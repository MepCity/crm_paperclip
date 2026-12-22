"use client";

import type { ListView } from "@crm/core/records";
import { useMemo } from "react";
import { english, type MessageKey, type MessageValues } from "./catalogs";
import { useUiTranslations } from "./client-provider";

/** Flat label groups other namespaces publish for record chrome, searched in order. */
const LABEL_GROUPS: readonly (readonly [string, Record<string, unknown>])[] = [
  ["commerce.labels", english.commerce.labels],
  ["work.labels", english.work.labels],
  ["work.calls", english.work.calls],
  ["crm.list", english.crm.list],
  ["modules.emails", english.modules.emails],
];

export function useRecordLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (label: string) => {
      const entry = Object.entries(english.records.chrome).find(([, value]) => value === label);
      if (entry) return t(`records.chrome.${entry[0]}` as MessageKey);
      const action = Object.entries(english.records.actions).find(([, value]) => value === label);
      if (action) return t(`records.actions.${action[0]}` as MessageKey);
      const transfer = english.records.transfer;
      for (const [module, names] of Object.entries(english.metadata.modules)) {
        if (label === `Export ${names.plural}` && Object.hasOwn(transfer.exportItem, module))
          return t(`records.transfer.exportItem.${module}` as MessageKey);
        if (label === `Import ${names.plural}` && Object.hasOwn(transfer.importItem, module))
          return t(`records.transfer.importItem.${module}` as MessageKey);
      }
      for (const [prefix, group] of LABEL_GROUPS) {
        const hit = Object.entries(group).find(([, value]) => value === label);
        if (hit) return t(`${prefix}.${hit[0]}` as MessageKey);
      }
      for (const [module, names] of Object.entries(english.metadata.modules)) {
        // Some modules name the rail control with the plural; the Turkish wording uses the singular.
        if (
          label === `Organize ${names.singular} Details` ||
          label === `Organize ${names.plural} Details`
        )
          return t("records.chrome.organizeDetails", {
            module: t(`metadata.modules.${module}.singular` as MessageKey),
          });
        if (label === names.singular) return t(`metadata.modules.${module}.singular` as MessageKey);
        if (label === names.plural) return t(`metadata.modules.${module}.plural` as MessageKey);
      }
      if (label === "Edit") return t("common.actions.edit");
      if (label === "Add") return t("records.links.addConfirm");
      return label;
    },
    [t],
  );
}

/** A " - Contacts" relation suffix with the module name in the interface language. */
export function moduleSuffixLabel(suffix: string, recordLabel: (label: string) => string): string {
  const match = /^(\s*-\s+)(.+)$/.exec(suffix);
  return match?.[1] && match[2] ? `${match[1]}${recordLabel(match[2])}` : suffix;
}

export function builtInViewLabel(
  view: Pick<ListView, "name" | "systemDefined" | "isDefault">,
  plural: string,
  translatedPlural: string,
  t: (key: MessageKey, values?: MessageValues) => string,
): string {
  if (!view.systemDefined) return view.name;
  const names = {
    [`All ${plural}`]: "records.chrome.allRecords",
    [`My ${plural}`]: "records.chrome.myRecords",
    [`All Locked ${plural}`]: "records.chrome.allLockedRecords",
    [`Unread ${plural}`]: "records.chrome.unreadRecords",
    [`All Active ${plural}`]: "records.chrome.allActiveRecords",
    [`My Active ${plural}`]: "records.chrome.myActiveRecords",
    [`Open ${plural}`]: "records.chrome.openRecords",
    [`Closed ${plural}`]: "records.chrome.closedRecords",
    [`Escalated ${plural}`]: "records.chrome.escalatedRecords",
    [`Today’s ${plural}`]: "records.chrome.todayRecords",
    [`Today's ${plural}`]: "records.chrome.todayRecords",
  } as const;
  const key = names[view.name];
  if (key) return t(key, { module: translatedPlural });
  const own = Object.entries(english.metadata.views).find(([, name]) => name === view.name);
  return own ? t(`metadata.views.${own[0]}` as MessageKey) : view.name;
}
