import { createTranslator } from "next-intl";
import { catalogTexts, english, otherTexts, turkish } from "#catalog-source";
import type { UiLanguage } from "./resolve-language";

export { english, turkish };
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

/** Every language has every text: `catalogs.test.ts` fails when one is missing or malformed. */
export function catalog(language: UiLanguage) {
  const messages = catalogTexts(language);
  let known = catalogs.get(messages);
  if (!known) {
    known = { messages, fallbacks: new Set() };
    catalogs.set(messages, known);
  }
  return known;
}
const catalogs = new WeakMap<Messages, { messages: Messages; fallbacks: ReadonlySet<string> }>();

type Translate = (key: string, values?: MessageValues) => string;
const translators = new Map<UiLanguage, Translate>();
/** Every component that shows text asks for this: one translator per language serves them all. */
export function translator(language: UiLanguage, selected?: Tree): Translate {
  if (selected) return createTranslation(language, mergeCatalog(english, selected));
  let shared = translators.get(language);
  if (!shared) {
    // The browser gets the whole catalog after the first modules asked for a translator.
    let texts: Tree | undefined;
    let translate: Translate = () => SAFE_ERROR;
    shared = (key, values) => {
      const now = catalogTexts(language);
      if (now !== texts) {
        texts = now;
        translate = createTranslation(language, catalog(language));
      }
      return translate(key, values);
    };
    translators.set(language, shared);
  }
  return shared;
}

function createTranslation(
  language: UiLanguage,
  merged: { messages: Tree; fallbacks: ReadonlySet<string> },
): Translate {
  const options = {
    timeZone: "UTC",
    onError: () => {
      throw new Error("InvalidMessage");
    },
  };
  const en = createTranslator({ ...options, locale: "en", messages: catalogTexts("en") });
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
      const other = otherTexts(language);
      return other ? translator(other)(key, values) : SAFE_ERROR;
    }
  };
}
