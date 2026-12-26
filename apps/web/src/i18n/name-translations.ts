import { byName, COUNTRY_SET, INDUSTRY_SET, SOURCE_SET } from "@crm/core/customization/global-sets";
import { ADDRESS_PARTS, type FieldDefinition } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { PIPELINE_FIELD, STANDARD_PIPELINE } from "@crm/core/records/pipelines";
import type { NameTranslations } from "@crm/core/translations/model";
import { english, type MessageKey, turkish } from "./catalogs";
import type { ModuleName, ModuleNames } from "./module-names";
import type { UiLanguage } from "./resolve-language";

type Forms = Partial<ModuleName>;
type Entry = readonly [source: string, text: string];
const builtIn = english.metadata.modules as Record<string, ModuleName>;
/** Modules that screens also look up under another name. */
const STORED_AS: Readonly<Record<string, string>> = {
  Meetings: "Events",
  Stage_History: "DealHistory",
};
const LIST_STORED_AS: Readonly<Record<string, string>> = { "webform-usage": "webformUsage" };

/** Words of the record page that share the catalogue of the related lists but name no list. */
const NOT_A_LIST = new Set(["overview", "timeline", "relatedList", "addLink", "webform-usage"]);
export const translatableRelatedLists = Object.entries(english.metadata.relatedLists).filter(
  ([key]) => !NOT_A_LIST.has(key),
);
export const isNamedModule = (module: string) =>
  Object.hasOwn(builtIn, module) || isMadeModule(module);

const own = <T>(tree: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
  tree && Object.hasOwn(tree, name) ? tree[name] : undefined;
const ofModule = <T>(tree: Readonly<Record<string, T>> | undefined, module: string) =>
  own(tree, STORED_AS[module] ?? module);

/** The text for a name; also when the name is already the text, as in metadata adapted before. */
const textOf = (entry: Entry | undefined, name: string): string | undefined =>
  entry && (entry[0] === name || entry[1] === name) ? entry[1] : undefined;

/** The person of an activity under its ready name, which other modules word differently. */
export const isActivityContact = (
  module: string,
  field: { apiName: string; label: string },
): boolean =>
  ["Tasks", "Meetings", "Events", "Calls"].includes(module) &&
  field.apiName === "Who_Id" &&
  field.label === "Contact Name";

export const translatedField = (
  names: NameTranslations | null,
  module: string,
  field: { apiName: string; label: string },
) => textOf(own(ofModule(names?.fields, module), field.apiName), field.label);

/** The names as they are stored, for the screens that change them; see `OriginalNames`. */
export const ORIGINAL_NAMES: NameTranslations = {
  modules: {},
  layouts: {},
  sections: {},
  fields: {},
  picklists: {},
  relatedLists: {},
};

type Options = Readonly<Record<string, string>>;
type ShippedOptions = Readonly<Record<string, Readonly<Record<string, Options>>>>;
const shippedSources: ShippedOptions = english.metadata.picklistValues;
const shippedTexts: ShippedOptions = turkish.metadata.picklistValues;

/** The option for "no value"; every picklist may have it, those the organization made too. */
export const NO_VALUE = "-None-";
const NO_VALUE_TEXT = turkish.records.form.multiselectNone;

/** Taxes read "Name - rate %"; the rate is the organization's, the first two names are not. */
const TAX_FIELD = /^(Header_)?Tax$/;
const TAX_RATE = / - ([\d.]+) %$/;
/** The shipped wordings are written for a rate of 0; Turkish does without the empty decimal. */
const withRate = (text: string, rate: string) =>
  text.includes("0.0") ? text.replace("0.0", rate) : text.replace("0", rate.replace(/\.0$/, ""));

/** What a field says about the global set it takes its options from. */
export type SetOptions = Pick<FieldDefinition, "globalSet" | "alphabetical">;

/** The organization names the parent; each member has the shared name of its address part. */
export function addressPartLabel(
  field: Pick<FieldDefinition, "label" | "addressPart">,
  language: UiLanguage,
): string | undefined {
  if (!field.addressPart) return undefined;
  const { suffix } = field.addressPart;
  const ending = ` - ${ADDRESS_PARTS[suffix][0]}`;
  const labels = language === "tr" ? turkish.metadata.addressParts : english.metadata.addressParts;
  if (field.label.endsWith(ending))
    return `${field.label.slice(0, -ending.length)} - ${labels[suffix]}`;
}
/** The ready-made sets hold the options of these fields. */
const SET_FIELDS: Readonly<Record<string, string>> = {
  [SOURCE_SET]: "Lead_Source",
  [INDUSTRY_SET]: "Industry",
};

const COUNTRY_FIELD = /^((Billing|Shipping|Mailing|Other)_)?Country$/;
/** The wording the product has for the options of a field; the address fields share the countries. */
export function shippedOptions(
  module: string,
  field: string,
  globalSet?: string,
): { sources: Options; texts: Options } | undefined {
  if (globalSet === COUNTRY_SET)
    return { sources: english.metadata.countries, texts: turkish.metadata.countries };
  const ready = globalSet && own(SET_FIELDS, globalSet);
  if (ready) return shippedOptions("Leads", ready);
  const sources = own(ofModule(shippedSources, module), field);
  const texts = own(ofModule(shippedTexts, module), field);
  if (sources && texts) return { sources, texts };
  if (module === "Deals" && field === PIPELINE_FIELD)
    return {
      sources: { [STANDARD_PIPELINE]: english.access.builtInNames.Standard },
      texts: { [STANDARD_PIPELINE]: turkish.access.builtInNames.Standard },
    };
  return COUNTRY_FIELD.test(field) && Object.hasOwn(builtIn, STORED_AS[module] ?? module)
    ? { sources: english.metadata.countries, texts: turkish.metadata.countries }
    : undefined;
}

type Option = { storedValue: string; displayValue: string };

/**
 * What the options of a field are called: the organization's translation, then the product's
 * wording for its own values. An option with a changed name keeps it. Undefined when neither says
 * anything about the field.
 */
export function optionTexts(
  names: NameTranslations | null,
  language: UiLanguage,
  module: string,
  field: string,
  globalSet?: string,
): ((option: Option) => string | undefined) | undefined {
  const translated = own(ofModule(names?.picklists, module), field);
  const isShipped = language === "tr" && names !== ORIGINAL_NAMES;
  if (!translated && !isShipped) return undefined;
  const shipped = isShipped ? shippedOptions(module, field, globalSet) : undefined;
  return ({ storedValue, displayValue }) => {
    const text = textOf(own(translated, storedValue), displayValue);
    if (text !== undefined || !isShipped) return text;
    if (storedValue === NO_VALUE) return textOf([NO_VALUE, NO_VALUE_TEXT], displayValue);
    const source = own(shipped?.sources, storedValue);
    const ready = own(shipped?.texts, storedValue);
    if (!source || !ready) return undefined;
    const rate = TAX_FIELD.test(field) && TAX_RATE.exec(displayValue)?.[1];
    return rate && withRate(source, rate) === displayValue
      ? withRate(ready, rate)
      : textOf([source, ready], displayValue);
  };
}

/** The options in the language, their stored values untouched. */
export function namedOptions<Choice extends Option>(
  names: NameTranslations | null,
  language: UiLanguage,
  module: string,
  field: string,
  options: readonly Choice[] | undefined,
  { globalSet, alphabetical }: SetOptions = {},
): readonly Choice[] | undefined {
  const textFor = options && optionTexts(names, language, module, field, globalSet);
  const named = textFor
    ? options.map((option) => {
        const displayValue = textFor(option);
        return displayValue === undefined ? option : { ...option, displayValue };
      })
    : options;
  // In the order of the names that are read.
  return named && alphabetical ? byName(named, language) : named;
}

/** The field with its options in the language. */
export function withTranslatedOptions<
  Field extends Pick<FieldDefinition, "apiName" | "picklist"> & SetOptions,
>(names: NameTranslations | null, language: UiLanguage, module: string, field: Field): Field {
  const picklist = namedOptions(names, language, module, field.apiName, field.picklist, field);
  return picklist === field.picklist ? field : { ...field, picklist };
}

type Named = { apiName: string; fields: readonly FieldDefinition[] };
type Known = WeakMap<object, WeakMap<object, unknown>>;
const translatedModules: Record<UiLanguage, Known> = { en: new WeakMap(), tr: new WeakMap() };
const NO_TRANSLATIONS = {};
/**
 * A module as the screens read it: the options of its fields in the language. Labels are left
 * alone, the display adapter puts them in the language where they are shown. Every part of a page
 * gets the same object.
 */
export function withTranslatedModule<Module extends Named>(
  names: NameTranslations | null,
  language: UiLanguage,
  module: Module,
): Module {
  const key = names ?? NO_TRANSLATIONS;
  const known = translatedModules[language].get(key) ?? new WeakMap<object, unknown>();
  translatedModules[language].set(key, known);
  const before = known.get(module) as Module | undefined;
  if (before) return before;
  const result = {
    ...module,
    fields: module.fields.map((field) =>
      withTranslatedOptions(names, language, module.apiName, field),
    ),
  };
  known.set(module, result);
  return result;
}

/** Sections and layouts are looked up by their title, the only thing the screens know of them. */
export function translatedTitle(
  names: NameTranslations | null,
  kind: "sections" | "layouts",
  module: string,
  title: string,
): string | undefined {
  const entries = Object.values(ofModule(names?.[kind], module) ?? {});
  return (
    entries.find(([source]) => source === title)?.[1] ??
    entries.find(([, text]) => text === title)?.[1]
  );
}

export function layoutSectionLabel(
  names: NameTranslations | null,
  module: string,
  title: string,
  language: UiLanguage,
  t: (key: MessageKey) => string,
): string {
  const translated = translatedTitle(names, "sections", module, title);
  if (translated !== undefined) return translated;
  const builtIn = own(english.metadata.sections as Record<string, string>, title);
  return language === "tr" && builtIn === title
    ? t(`metadata.sections.${title}` as MessageKey)
    : title;
}

export const translatedRelatedList = (names: NameTranslations | null, key: string) =>
  own(names?.relatedLists, LIST_STORED_AS[key] ?? key)?.[1];

/**
 * The names modules are shown with: the organization's translation of its current name, then its
 * own name. A form without either is left out, and the catalogue decides.
 */
export function shownModuleNames(
  names: ModuleNames | null,
  translations: NameTranslations | null,
): Readonly<Record<string, Forms>> | null {
  const translated = Object.entries(translations?.modules ?? {});
  if (!translated.length) return names;
  const shown: Record<string, Forms> = { ...names };
  for (const [module, forms] of translated) {
    const current: Forms = { ...names?.[module] };
    for (const form of ["singular", "plural"] as const) {
      const entry = forms[form];
      if (entry && entry[0] === (names?.[module]?.[form] ?? builtIn[module]?.[form]))
        current[form] = entry[1];
    }
    if (!Object.keys(current).length) continue;
    shown[module] = current;
    if (module === "Events") shown.Meetings = current;
  }
  return shown;
}
