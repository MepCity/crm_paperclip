import type { OrgContext } from "@crm/core";
import {
  arrangeTranslations,
  type NameCatalogue,
  type NameTranslations,
  nameKey,
  organizationNames,
  readNameTranslations,
  type StoredName,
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

/** The organization's translations for the screens of one request; null when it shows none. */
export const shownTranslations = cache(
  async (ctx: OrgContext, language: UiLanguage): Promise<NameTranslations | null> => {
    const stored = await readNameTranslations(ctx, language);
    const names = stored && arrangeTranslations(stored);
    if (!names) return null;
    // Several modules hold the same long lists, such as countries; an object is sent only once.
    const lists = new Map<string, NameTranslations["picklists"][string][string]>();
    const once = (list: NameTranslations["picklists"][string][string]) => {
      const text = JSON.stringify(list);
      const known = lists.get(text) ?? list;
      lists.set(text, known);
      return known;
    };
    return {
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
  },
);
