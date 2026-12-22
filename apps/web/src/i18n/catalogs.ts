import { createTranslator } from "next-intl";
import approvalsEn from "../../messages/en/approvals.json";
import automationEn from "../../messages/en/automation.json";
import chatEn from "../../messages/en/chat.json";
import commonEn from "../../messages/en/common.json";
import criteriaEn from "../../messages/en/criteria.json";
import dashboardsEn from "../../messages/en/dashboards.json";
import feedsEn from "../../messages/en/feeds.json";
import metadataEn from "../../messages/en/metadata.json";
import modulesEn from "../../messages/en/modules.json";
import recordsEn from "../../messages/en/records.json";
import reportsEn from "../../messages/en/reports.json";
import settingsEn from "../../messages/en/settings.json";
import shellEn from "../../messages/en/shell.json";
import approvalsTr from "../../messages/tr/approvals.json";
import automationTr from "../../messages/tr/automation.json";
import chatTr from "../../messages/tr/chat.json";
import commonTr from "../../messages/tr/common.json";
import criteriaTr from "../../messages/tr/criteria.json";
import dashboardsTr from "../../messages/tr/dashboards.json";
import feedsTr from "../../messages/tr/feeds.json";
import metadataTr from "../../messages/tr/metadata.json";
import modulesTr from "../../messages/tr/modules.json";
import recordsTr from "../../messages/tr/records.json";
import reportsTr from "../../messages/tr/reports.json";
import settingsTr from "../../messages/tr/settings.json";
import shellTr from "../../messages/tr/shell.json";
import type { UiLanguage } from "./resolve-language";

export const english = {
  common: commonEn,
  shell: shellEn,
  reports: reportsEn,
  settings: settingsEn,
  metadata: metadataEn,
  records: recordsEn,
  modules: modulesEn,
  chat: chatEn,
  dashboards: dashboardsEn,
  feeds: feedsEn,
  approvals: approvalsEn,
  automation: automationEn,
  criteria: criteriaEn,
};
export const turkish = {
  common: commonTr,
  shell: shellTr,
  reports: reportsTr,
  settings: settingsTr,
  metadata: metadataTr,
  records: recordsTr,
  modules: modulesTr,
  chat: chatTr,
  dashboards: dashboardsTr,
  feeds: feedsTr,
  approvals: approvalsTr,
  automation: automationTr,
  criteria: criteriaTr,
};
export type Messages = typeof english;
type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}`;
}[keyof T & string];
export type MessageKey = Paths<Messages>;
export type MessageValues = Record<string, string | number | Date>;
export const SAFE_ERROR = english.common.error;

type Tree = { [key: string]: string | Tree };

/** Keep provenance: an English fallback must use English plural rules. */
export function mergeCatalog(base: Tree, selected: Tree, prefix = "") {
  const messages: Tree = {};
  const fallbacks = new Set<string>();
  for (const [key, value] of Object.entries(base)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const leaf = selected[key];
    if (typeof value === "string") {
      if (typeof leaf === "string" && leaf.trim()) messages[key] = leaf;
      else {
        messages[key] = value;
        fallbacks.add(path);
      }
    } else {
      const nested = mergeCatalog(value, typeof leaf === "object" ? leaf : {}, path);
      messages[key] = nested.messages;
      for (const item of nested.fallbacks) fallbacks.add(item);
    }
  }
  return { messages, fallbacks };
}

export function catalog(language: UiLanguage) {
  return mergeCatalog(english, language === "tr" ? turkish : english);
}

export function translator(
  language: UiLanguage,
  selected: Tree = language === "tr" ? turkish : english,
) {
  const merged = mergeCatalog(english, selected);
  const options = {
    timeZone: "UTC",
    onError: () => {
      throw new Error("InvalidMessage");
    },
  };
  const en = createTranslator({ ...options, locale: "en", messages: english });
  const active = createTranslator({
    ...options,
    locale: language,
    messages: merged.messages as Messages,
  });
  return (key: string, values?: MessageValues): string => {
    try {
      if (!merged.fallbacks.has(key)) return active(key as MessageKey, values);
    } catch {
      /* Retry the original English ICU message, without logging parameters. */
    }
    try {
      return en(key as MessageKey, values);
    } catch {
      return SAFE_ERROR;
    }
  };
}
