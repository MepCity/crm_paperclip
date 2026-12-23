import type { FieldDefinition } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import type { NameTranslations } from "@crm/core/translations/model";
import { english } from "./catalogs";
import type { ModuleName, ModuleNames } from "./module-names";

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

export const translatedField = (
  names: NameTranslations | null,
  module: string,
  field: { apiName: string; label: string },
) => textOf(own(ofModule(names?.fields, module), field.apiName), field.label);

/** The translations of a field's options by stored value, when it has any. */
export const translatedOptions = (names: NameTranslations | null, module: string, field: string) =>
  own(ofModule(names?.picklists, module), field);

export const translatedOption = (
  options: Readonly<Record<string, Entry>> | undefined,
  option: { storedValue: string; displayValue: string },
) => textOf(own(options, option.storedValue), option.displayValue);

/** The field with translated options, their stored values untouched; the same field without any. */
export function withTranslatedOptions<Field extends FieldDefinition>(
  names: NameTranslations | null,
  module: string,
  field: Field,
): Field {
  const options = field.picklist && translatedOptions(names, module, field.apiName);
  if (!options) return field;
  return {
    ...field,
    picklist: field.picklist?.map((option) => {
      const displayValue = translatedOption(options, option);
      return displayValue === undefined ? option : { ...option, displayValue };
    }),
  };
}

type Named = { apiName: string; fields: readonly FieldDefinition[] };
const translatedModules = new WeakMap<NameTranslations, WeakMap<object, unknown>>();
/**
 * A module as the screens read it: the options of its fields translated. Labels are left alone,
 * the display adapter puts them in the language where they are shown. Every part of a page gets
 * the same object.
 */
export function withTranslatedModule<Module extends Named>(
  names: NameTranslations,
  module: Module,
): Module {
  const known = translatedModules.get(names) ?? new WeakMap<object, unknown>();
  translatedModules.set(names, known);
  const before = known.get(module) as Module | undefined;
  if (before) return before;
  const result = {
    ...module,
    fields: module.fields.map((field) => withTranslatedOptions(names, module.apiName, field)),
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
