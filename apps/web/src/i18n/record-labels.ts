"use client";

import type { ListView } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { shareViewOf } from "@crm/core/records/record-shares";
import { useMemo } from "react";
import { english, type MessageKey, type MessageValues, turkish } from "./catalogs";
import { useUiTranslations } from "./client-provider";

/** Flat label groups other namespaces publish for record chrome, searched in order. */
const LABEL_GROUPS: readonly (readonly [string, Record<string, unknown>])[] = [
  ["commerce.labels", english.commerce.labels],
  ["work.labels", english.work.labels],
  ["work.calls", english.work.calls],
  ["crm.list", english.crm.list],
  ["crm.timeline", english.crm.timeline],
  ["crm.related", english.crm.related],
  ["modules.emails", english.modules.emails],
  ["projects.template", english.projects.template],
];

/** The labels of a made module's screens, which carry its API name where a name belongs. */
function madeLabel(label: string, t: (key: MessageKey, values?: MessageValues) => string) {
  const [, before = "", module = "", many, after = ""] =
    /^((?:Export|Import|Organize) )?(CustomModule\d+)(s)?( Details)?$/.exec(label) ?? [];
  if (!isMadeModule(module)) return undefined;
  if (before === "Export " || before === "Import ")
    return t(
      `records.transfer.${before === "Export " ? "export" : "import"}Item.${module}` as MessageKey,
    );
  const singular = t(`metadata.modules.${module}.singular` as MessageKey);
  if (before && after) return t("records.chrome.organizeDetails", { module: singular });
  return many ? t(`metadata.modules.${module}.plural` as MessageKey) : singular;
}

export function useRecordLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (label: string) => {
      const made = madeLabel(label, t);
      if (made) return made;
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

/** The ready views of a made module are known by their id: their stored name follows a rename. */
const MADE_VIEW = /^(all|my|all-locked)-custommodule\d+$/;
const MADE_VIEW_NAMES = {
  all: "allRecords",
  my: "myRecords",
  "all-locked": "allLockedRecords",
} as const;

/** Views every organization starts with that people may change; the name shows whether they did. */
const STARTER_VIEWS: Readonly<Record<string, string | undefined>> = {
  "junk-leads": english.metadata.views.junkLeads,
  "not-qualified-leads": english.metadata.views.notQualifiedLeads,
  "open-leads": english.metadata.views.openLeads,
};

/** Modules whose "Shared by Me" view the reference words differently in Turkish. */
const SHARED_BY_ME_PEOPLE: ReadonlySet<string> = new Set(["Contacts", "Accounts", "Deals"]);

export function builtInViewLabel(
  view: Pick<ListView, "name" | "systemDefined" | "isDefault"> & { id?: string },
  plural: string,
  translatedPlural: string,
  t: (key: MessageKey, values?: MessageValues) => string,
): string {
  const starter = STARTER_VIEWS[view.id ?? ""];
  if (!view.systemDefined && starter !== view.name) return view.name;
  const shared = shareViewOf(view.id ?? "");
  if (shared) {
    const byMe = SHARED_BY_ME_PEOPLE.has(plural) ? "sharedByMePeople" : "sharedByMe";
    return t(`records.chrome.${shared === "shared-by-me" ? byMe : "sharedToMe"}`, {
      module: translatedPlural,
    });
  }
  const views = MADE_VIEW.exec(view.id ?? "")?.[1];
  if (views)
    return t(`records.chrome.${MADE_VIEW_NAMES[views as keyof typeof MADE_VIEW_NAMES]}`, {
      module: translatedPlural,
    });
  const own = Object.entries(english.metadata.views).find(([, name]) => name === view.name);
  const ownName = own && t(`metadata.views.${own[0]}` as MessageKey);
  // The catalogs themselves, for `t` answers with the name an organization chose.
  const renamed = ![english, turkish].some(({ metadata }) =>
    Object.values(metadata.modules).some((name) => name.plural === translatedPlural),
  );
  // A wording of its own comes before the pattern, but only the pattern can say the name that an
  // organization gave the module.
  if (ownName && !renamed) return ownName;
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
  return key ? t(key, { module: translatedPlural }) : (ownName ?? view.name);
}
