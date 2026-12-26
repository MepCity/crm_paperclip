import type { FieldDefinition, ModuleMetadata, PicklistOption } from "@crm/core/records";
import type { NameTranslations } from "@crm/core/translations/model";
import { useMemo } from "react";
import { accessName } from "./access-names";
import { english, type MessageKey, type MessageValues } from "./catalogs";
import {
  useModuleNames,
  useNameTranslations,
  useUiLanguage,
  useUiTranslations,
} from "./client-provider";
import type { ModuleNames } from "./module-names";
import {
  addressPartLabel,
  isActivityContact,
  optionTexts,
  shownModuleNames,
  translatedField,
  translatedRelatedList,
  translatedTitle,
  withTranslatedOptions,
} from "./name-translations";
import type { UiLanguage } from "./resolve-language";

/** The first key of each English text: a table asks for the same few labels in every cell. */
const keysOf = <T>(entries: Record<string, T>, text: (value: T) => string) => {
  const keys = new Map<string, string>();
  for (const [key, value] of Object.entries(entries))
    if (!keys.has(text(value))) keys.set(text(value), key);
  return keys;
};
const itself = (text: string) => text;
const fieldKeys = keysOf<string>(english.metadata.fields, itself);
const relatedListKeys = keysOf<string>(english.metadata.relatedLists, itself);
const pluralKeys = keysOf<{ plural: string }>(english.metadata.modules, ({ plural }) => plural);

export interface MetadataDisplayAdapter {
  language: UiLanguage;
  getModuleSingular(moduleApiName: string, fallback?: string): string;
  getModulePlural(moduleApiName: string, fallback?: string): string;
  getFieldLabel(
    moduleApiName: string,
    field: Pick<FieldDefinition, "apiName" | "label" | "custom" | "addressPart">,
  ): string;
  /** A label a screen has in its messages for a field of a module; `key` says which one. */
  getFieldText(moduleApiName: string, fieldApiName: string, key: MessageKey): string;
  /** `custom`: a name the organization typed, which is shown as it is. */
  getNamedLabel(label: string, custom?: boolean): string;
  getRelatedListTitle(id: string, fallbackTitle: string): string;
  getLayoutSectionLabel(moduleApiName: string, sectionTitle: string): string;
  getLayoutLabel(moduleApiName: string, layoutName: string): string;
  getPicklistOptionLabel(
    moduleApiName: string,
    fieldApiName: string,
    option: PicklistOption,
    /** The global set of the field, whose options have names of their own. */
    globalSet?: string,
  ): string;
  adaptField(moduleApiName: string, field: FieldDefinition): FieldDefinition;
  adaptModule(module: ModuleMetadata): ModuleMetadata;
}

/**
 * The one place that decides which name a person reads: the organization's translation of the
 * current name, then the name the organization gave, then the product's wording in the language.
 */
export function createMetadataDisplayAdapter(
  t: (key: MessageKey, values?: MessageValues) => string,
  language: UiLanguage,
  ownNames: ModuleNames | null = null,
  translations: NameTranslations | null = null,
): MetadataDisplayAdapter {
  const isTr = language === "tr";
  const names = shownModuleNames(ownNames, translations);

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
    const labelKey = fieldKeys.get(label);
    const builtIn = labelKey
      ? (english.metadata.fields as Record<string, string>)[labelKey]
      : undefined;
    if (builtIn === label && isTr) {
      return t(`metadata.fields.${labelKey}` as MessageKey);
    }
    return relationText(label) || label;
  }

  /** Related-list titles, module plurals and their `Child (Relation)` pairs. */
  function relationText(label: string): string | undefined {
    const listKey = relatedListKeys.get(label);
    if (listKey) return t(`metadata.relatedLists.${listKey}` as MessageKey);
    const moduleKey = pluralKeys.get(label);
    if (moduleKey) return t(`metadata.modules.${moduleKey}.plural` as MessageKey);
    const pair = /^(.+) \((.+)\)$/.exec(label);
    if (!pair?.[1] || !pair[2]) return undefined;
    const child = relationText(pair[1]);
    const relation = relationText(pair[2]);
    return child && relation ? `${child} (${relation})` : undefined;
  }

  function getFieldLabel(
    _moduleApiName: string,
    field: Pick<FieldDefinition, "apiName" | "label" | "custom" | "addressPart">,
  ): string {
    const translated = translatedField(translations, _moduleApiName, field);
    if (translated !== undefined) return translated;
    if (field.custom) return addressPartLabel(field, language) ?? field.label;
    if (
      ["Meetings", "Events"].includes(_moduleApiName) &&
      ["Title", "Event_Title"].includes(field.apiName) &&
      isTr &&
      field.label === "Title"
    )
      return t("metadata.fields.Meeting_Title");
    // Activities word the person they are with differently from the other modules.
    if (isTr && isActivityContact(_moduleApiName, field))
      return t("metadata.fields.Activity_Contact_Name");
    const labelKey = fieldKeys.get(field.label) ?? field.label.replace(/\s+/g, "_");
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

  function getFieldText(moduleApiName: string, fieldApiName: string, key: MessageKey): string {
    const label = (english.metadata.fields as Record<string, string>)[fieldApiName];
    const translated =
      label && translatedField(translations, moduleApiName, { apiName: fieldApiName, label });
    return translated || t(key);
  }

  function getRelatedListTitle(id: string, fallbackTitle: string): string {
    const camelId = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const key = (english.metadata.relatedLists as Record<string, string>)[id]
      ? id
      : (english.metadata.relatedLists as Record<string, string>)[camelId]
        ? camelId
        : relatedListKeys.get(fallbackTitle);
    if (!key) {
      return relationText(fallbackTitle) || fallbackTitle;
    }
    const builtIn = (english.metadata.relatedLists as Record<string, string>)[key];
    const translated = translatedRelatedList(translations, key);
    if (translated !== undefined && (fallbackTitle === builtIn || fallbackTitle === translated))
      return translated;
    if (!builtIn || fallbackTitle !== builtIn) {
      return fallbackTitle;
    }
    if (isTr) {
      return t(`metadata.relatedLists.${key}` as MessageKey);
    }
    return fallbackTitle;
  }

  function getLayoutLabel(moduleApiName: string, layoutName: string): string {
    return (
      translatedTitle(translations, "layouts", moduleApiName, layoutName) ??
      accessName(layoutName, t)
    );
  }

  function getLayoutSectionLabel(moduleApiName: string, sectionTitle: string): string {
    const translated = translatedTitle(translations, "sections", moduleApiName, sectionTitle);
    if (translated !== undefined) return translated;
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
    moduleApiName: string,
    fieldApiName: string,
    option: PicklistOption,
    globalSet?: string,
  ): string {
    const textFor = optionTexts(translations, language, moduleApiName, fieldApiName, globalSet);
    return textFor?.(option) ?? option.displayValue;
  }

  // Lists ask for the same fields at every render, and some hold thousands of options.
  const adapted = new WeakMap<FieldDefinition, Map<string, FieldDefinition>>();
  function adaptField(moduleApiName: string, field: FieldDefinition): FieldDefinition {
    const known = adapted.get(field) ?? new Map<string, FieldDefinition>();
    const before = known.get(moduleApiName);
    if (before) return before;
    const label = getFieldLabel(moduleApiName, field);
    const optioned = withTranslatedOptions(translations, language, moduleApiName, field);
    // The product's own list of rows; those that organizations make are named by them.
    const subform = field.subform?.system && field.subform;
    const named = subform
      ? {
          ...optioned,
          subform: {
            ...subform,
            columns: subform.columns.map((column) => ({
              ...withTranslatedOptions(translations, language, moduleApiName, column),
              label: getFieldLabel(moduleApiName, column),
            })),
          },
        }
      : optioned;
    const result = label === field.label ? named : { ...named, label };
    known.set(moduleApiName, result);
    adapted.set(field, known);
    return result;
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
    getFieldText,
    getNamedLabel,
    getRelatedListTitle,
    getLayoutSectionLabel,
    getLayoutLabel,
    getPicklistOptionLabel,
    adaptField,
    adaptModule,
  };
}

export function useMetadataDisplayAdapter(): MetadataDisplayAdapter {
  const language = useUiLanguage();
  const t = useUiTranslations();
  const names = useModuleNames();
  const translations = useNameTranslations();
  return useMemo(
    () => createMetadataDisplayAdapter(t, language, names, translations),
    [t, language, names, translations],
  );
}
