"use client";

import type { FieldDefinition, ModuleMetadata, PicklistOption } from "@crm/core/records";
import { useMemo } from "react";
import { english, type MessageKey, type MessageValues } from "./catalogs";
import { useModuleNames, useUiLanguage, useUiTranslations } from "./client-provider";
import type { ModuleNames } from "./module-names";
import type { UiLanguage } from "./resolve-language";

export interface MetadataDisplayAdapter {
  language: UiLanguage;
  getModuleSingular(moduleApiName: string, fallback?: string): string;
  getModulePlural(moduleApiName: string, fallback?: string): string;
  getFieldLabel(
    moduleApiName: string,
    field: { apiName: string; label: string; custom?: boolean },
  ): string;
  /** `custom`: a name the organization typed, which is shown as it is. */
  getNamedLabel(label: string, custom?: boolean): string;
  getRelatedListTitle(id: string, fallbackTitle: string): string;
  getLayoutSectionLabel(moduleApiName: string, sectionTitle: string): string;
  getPicklistOptionLabel(
    moduleApiName: string,
    fieldApiName: string,
    option: PicklistOption,
  ): string;
  adaptField(moduleApiName: string, field: FieldDefinition): FieldDefinition;
  adaptModule(module: ModuleMetadata): ModuleMetadata;
}

export function createMetadataDisplayAdapter(
  t: (key: MessageKey, values?: MessageValues) => string,
  language: UiLanguage,
  names: ModuleNames | null = null,
): MetadataDisplayAdapter {
  const isTr = language === "tr";

  function getModuleSingular(moduleApiName: string, fallback?: string): string {
    const own = names?.[moduleApiName]?.singular;
    if (own) return own;
    const builtIn = (
      english.metadata.modules as Record<string, { singular: string; plural: string }>
    )[moduleApiName];
    if (builtIn && fallback && fallback !== builtIn.singular) {
      return fallback;
    }
    if (isTr && builtIn) {
      return t(`metadata.modules.${moduleApiName}.singular` as MessageKey);
    }
    return fallback ?? builtIn?.singular ?? moduleApiName;
  }

  function getModulePlural(moduleApiName: string, fallback?: string): string {
    const own = names?.[moduleApiName]?.plural;
    if (own) return own;
    const builtIn = (
      english.metadata.modules as Record<string, { singular: string; plural: string }>
    )[moduleApiName];
    if (builtIn && fallback && fallback !== builtIn.plural) {
      return fallback;
    }
    if (isTr && builtIn) {
      return t(`metadata.modules.${moduleApiName}.plural` as MessageKey);
    }
    return fallback ?? builtIn?.plural ?? moduleApiName;
  }

  function getNamedLabel(label: string, custom?: boolean): string {
    if (custom) return label;
    const labelKey = Object.entries(english.metadata.fields).find(
      ([, value]) => value === label,
    )?.[0];
    const builtIn = labelKey
      ? (english.metadata.fields as Record<string, string>)[labelKey]
      : undefined;
    if (builtIn === label && isTr) {
      return t(`metadata.fields.${labelKey}` as MessageKey);
    }
    return (isTr && relationText(label)) || label;
  }

  /** Related-list titles, module plurals and their `Child (Relation)` pairs. */
  function relationText(label: string): string | undefined {
    const listKey = Object.entries(english.metadata.relatedLists).find(
      ([, value]) => value === label,
    )?.[0];
    if (listKey) return t(`metadata.relatedLists.${listKey}` as MessageKey);
    const moduleKey = Object.entries(english.metadata.modules).find(
      ([, names]) => names.plural === label,
    )?.[0];
    if (moduleKey) return t(`metadata.modules.${moduleKey}.plural` as MessageKey);
    const pair = /^(.+) \((.+)\)$/.exec(label);
    if (!pair?.[1] || !pair[2]) return undefined;
    const child = relationText(pair[1]);
    const relation = relationText(pair[2]);
    return child && relation ? `${child} (${relation})` : undefined;
  }

  function getFieldLabel(
    _moduleApiName: string,
    field: { apiName: string; label: string; custom?: boolean },
  ): string {
    if (field.custom) {
      return field.label;
    }
    if (
      ["Meetings", "Events"].includes(_moduleApiName) &&
      ["Title", "Event_Title"].includes(field.apiName) &&
      isTr &&
      field.label === "Title"
    )
      return t("metadata.fields.Meeting_Title");
    const labelKey =
      Object.entries(english.metadata.fields).find(([, value]) => value === field.label)?.[0] ??
      field.label.replace(/\s+/g, "_");
    const builtInByLabel = (english.metadata.fields as Record<string, string>)[labelKey];
    if (builtInByLabel === field.label && isTr) {
      return t(`metadata.fields.${labelKey}` as MessageKey);
    }
    const builtIn = (english.metadata.fields as Record<string, string>)[field.apiName];
    if (!builtIn || field.label !== builtIn) {
      return field.label;
    }
    if (isTr) {
      return t(`metadata.fields.${field.apiName}` as MessageKey);
    }
    return field.label;
  }

  function getRelatedListTitle(id: string, fallbackTitle: string): string {
    const camelId = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const key = (english.metadata.relatedLists as Record<string, string>)[id]
      ? id
      : (english.metadata.relatedLists as Record<string, string>)[camelId]
        ? camelId
        : Object.entries(english.metadata.relatedLists).find(
            ([_, title]) => title === fallbackTitle,
          )?.[0];
    if (!key) {
      return (isTr && relationText(fallbackTitle)) || fallbackTitle;
    }
    const builtIn = (english.metadata.relatedLists as Record<string, string>)[key];
    if (!builtIn || fallbackTitle !== builtIn) {
      return fallbackTitle;
    }
    if (isTr) {
      return t(`metadata.relatedLists.${key}` as MessageKey);
    }
    return fallbackTitle;
  }

  function getLayoutSectionLabel(_moduleApiName: string, sectionTitle: string): string {
    const builtIn = (english.metadata.sections as Record<string, string>)[sectionTitle];
    if (!builtIn || sectionTitle !== builtIn) {
      return sectionTitle;
    }
    if (isTr) {
      return t(`metadata.sections.${sectionTitle}` as MessageKey);
    }
    return sectionTitle;
  }

  function getPicklistOptionLabel(
    _moduleApiName: string,
    _fieldApiName: string,
    option: PicklistOption,
  ): string {
    return option.displayValue;
  }

  function adaptField(moduleApiName: string, field: FieldDefinition): FieldDefinition {
    const adaptedLabel = getFieldLabel(moduleApiName, field);
    const adaptedPicklist = field.picklist?.map((opt) => ({
      ...opt,
      displayValue: getPicklistOptionLabel(moduleApiName, field.apiName, opt),
    }));
    if (adaptedLabel === field.label && (!adaptedPicklist || adaptedPicklist === field.picklist)) {
      return field;
    }
    return {
      ...field,
      label: adaptedLabel,
      ...(adaptedPicklist ? { picklist: adaptedPicklist } : {}),
    };
  }

  function adaptModule(module: ModuleMetadata): ModuleMetadata {
    const singularLabel = getModuleSingular(module.apiName, module.singularLabel);
    const pluralLabel = getModulePlural(module.apiName, module.pluralLabel);
    const fields = module.fields.map((f) => adaptField(module.apiName, f));
    const layout = module.layout.map((sec) => ({
      ...sec,
      label: getLayoutSectionLabel(module.apiName, sec.label),
    }));
    return {
      ...module,
      singularLabel,
      pluralLabel,
      fields,
      layout,
    };
  }

  return {
    language,
    getModuleSingular,
    getModulePlural,
    getFieldLabel,
    getNamedLabel,
    getRelatedListTitle,
    getLayoutSectionLabel,
    getPicklistOptionLabel,
    adaptField,
    adaptModule,
  };
}

export function useMetadataDisplayAdapter(): MetadataDisplayAdapter {
  const language = useUiLanguage();
  const t = useUiTranslations();
  const names = useModuleNames();
  return useMemo(() => createMetadataDisplayAdapter(t, language, names), [t, language, names]);
}
