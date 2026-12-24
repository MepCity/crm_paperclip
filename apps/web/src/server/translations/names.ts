import type { OrgContext } from "@crm/core";
import {
  type AccessSnapshot,
  can,
  catalogueNameOf,
  isCatalogueModule,
  permittedAccess,
} from "@crm/core/access";
import { isMadeModule } from "@crm/core/records/made-modules";
import {
  arrangeTranslations,
  type NameCatalogue,
  type NameTranslations,
  nameKey,
  organizationNames,
  readNameTranslations,
  type StoredName,
  type StoredTranslations,
  type TranslatableName,
  type TranslationLanguage,
} from "@crm/core/translations";
import { cache } from "react";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { isNamedModule, translatableRelatedLists } from "@/i18n/name-translations";
import type { UiLanguage } from "@/i18n/resolve-language";

/** Names with the wording the product has for them; exported for tests. */
export function withReadyTexts(
  names: readonly StoredName[],
  language: TranslationLanguage,
): TranslatableName[] {
  const t = translator(language);
  // Without the organization's own translations: what everybody sees who has none.
  const display = createMetadataDisplayAdapter(t, language);
  const shown = (name: StoredName): string => {
    const { source } = name;
    if (name.kind === "Modules")
      return name.builtIn
        ? t(`metadata.modules.${name.module}.${name.form}` as MessageKey)
        : source;
    if (name.kind === "Sections") return display.getLayoutSectionLabel(name.module, source);
    if (name.kind === "Fields")
      return display.getFieldLabel(name.module, {
        apiName: name.field,
        label: source,
        ...(name.custom ? { custom: true } : {}),
      });
    if (name.kind === "PicklistValues")
      return display.getPicklistOptionLabel(name.module, name.field, {
        storedValue: name.value,
        displayValue: source,
      });
    return source;
  };
  const related = translatableRelatedLists.map(([key, source]) => ({
    key: nameKey("RelatedLists", key),
    source,
    ready: t(`metadata.relatedLists.${key}` as MessageKey),
  }));
  // Stores such as the stage history have fields people see, but no name and no page of their own.
  const seen = names.filter(
    ({ kind, module }) => kind === "Fields" || kind === "PicklistValues" || isNamedModule(module),
  );
  return [
    ...seen.map((name) => {
      const text = shown(name);
      const known = text !== name.source || (language === "en" && name.builtIn);
      return { key: name.key, source: name.source, ...(known ? { ready: text } : {}) };
    }),
    ...related,
  ];
}

export async function nameCatalogue(
  ctx: OrgContext,
  language: TranslationLanguage,
): Promise<NameCatalogue> {
  const { names, gone } = await organizationNames(ctx);
  return { names: withReadyTexts(names, language), gone };
}

type Options = NameTranslations["picklists"][string][string];
const arranged = new WeakMap<StoredTranslations, NameTranslations | null>();
/** Arranged once for as long as the stored translations are the same object. */
function arrangedOnce(stored: StoredTranslations): NameTranslations | null {
  const before = arranged.get(stored);
  if (before !== undefined) return before;
  const names = arrangeTranslations(stored);
  // Several modules hold the same long lists, such as countries; an object is sent only once.
  const lists = new Map<string, Options>();
  const once = (list: Options) => {
    const text = JSON.stringify(list);
    const known = lists.get(text) ?? list;
    lists.set(text, known);
    return known;
  };
  const result = names && {
    ...names,
    picklists: Object.fromEntries(
      Object.entries(names.picklists).map(([module, fields]) => [
        module,
        Object.fromEntries(
          Object.entries(fields).map(([field, list]) => [field, once(list)] as const),
        ),
      ]),
    ),
  };
  arranged.set(stored, result);
  return result;
}

/** The organization's translations for the screens of one request; null when it shows none. */
export const shownTranslations = cache(
  async (ctx: OrgContext, language: UiLanguage): Promise<NameTranslations | null> => {
    const stored = await readNameTranslations(ctx, language);
    return stored && arrangedOnce(stored);
  },
);

/**
 * The same translations without the names a person is not told: made modules other than `known`,
 * and what is inside a module or field their profile hides.
 */
export function readableTranslations(
  names: NameTranslations | null,
  snapshot: AccessSnapshot,
  known: ReadonlySet<string>,
): NameTranslations | null {
  if (!names) return null;
  const isKnown = (module: string) => !isMadeModule(module) || known.has(module);
  const isOpen = (module: string) =>
    isKnown(module) &&
    (!isCatalogueModule(catalogueNameOf(module)) || can(snapshot, catalogueNameOf(module), "view"));
  const only = <T>(tree: Readonly<Record<string, T>>, keep: (name: string) => boolean) =>
    Object.fromEntries(Object.entries(tree).filter(([name]) => keep(name)));
  const readable = <T>(tree: Readonly<Record<string, Readonly<Record<string, T>>>>) =>
    Object.fromEntries(
      Object.entries(only(tree, isOpen)).map(([module, fields]) => [
        module,
        only(
          fields,
          (field) => permittedAccess(snapshot, catalogueNameOf(module), field) !== "hidden",
        ),
      ]),
    );
  return {
    ...names,
    modules: only(names.modules, isKnown),
    layouts: only(names.layouts, isOpen),
    sections: only(names.sections, isOpen),
    fields: readable(names.fields),
    picklists: readable(names.picklists),
  };
}
