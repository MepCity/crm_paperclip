import type { OrgContext } from "@crm/core";
import {
  arrangeTranslations,
  type NameTranslations,
  readNameTranslations,
  type StoredTranslations,
} from "@crm/core/translations";
import { cache } from "react";
import type { UiLanguage } from "@/i18n/resolve-language";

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
