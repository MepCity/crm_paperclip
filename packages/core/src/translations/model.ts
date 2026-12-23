/** Names an organization translates, without any server code: the browser loads this file. */

/** The languages the interface can be shown in; no other language could be seen by anybody. */
export const TRANSLATION_LANGUAGES = ["en", "tr"] as const;
export type TranslationLanguage = (typeof TRANSLATION_LANGUAGES)[number];

export const EXPORT_SCOPES = ["both", "untranslated", "translated"] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

/** An import can be looked up and undone for this long. */
export const HISTORY_DAYS = 60;

export const NAME_KINDS = [
  "Modules",
  "Layouts",
  "Sections",
  "Fields",
  "PicklistValues",
  "RelatedLists",
] as const;
export type NameKind = (typeof NAME_KINDS)[number];

/** The name a translation was made for, and the translation. */
export type Translation = readonly [source: string, text: string];
/** By name key; see `nameKey`. */
export type StoredTranslations = Readonly<Record<string, Translation>>;

/** One name that can be translated into one language. */
export interface TranslatableName {
  key: string;
  /** The name as it is stored. */
  source: string;
  /** What the product shows in this language by itself, when it knows the name. */
  ready?: string;
}
export interface NameCatalogue {
  names: readonly TranslatableName[];
  /** Whether the key belongs to a deleted field or module, which an older file can still hold. */
  gone(key: string): boolean;
}

/** `PicklistValues.Leads.Lead_Status.Contacted`; dots inside a part are escaped. */
export const nameKey = (kind: NameKind, ...parts: readonly string[]): string =>
  [
    kind,
    ...parts.map((part) =>
      part.replace(/[\\.=\n\r]/g, (found) =>
        found === "\n" ? "\\n" : found === "\r" ? "\\r" : `\\${found}`,
      ),
    ),
  ].join(".");

export const unescapeText = (text: string): string =>
  text.replace(/\\(.)/g, (_, found: string) =>
    found === "n" ? "\n" : found === "r" ? "\r" : found,
  );

/** The parts of a key, unescaped, the kind first. */
export const keyParts = (key: string): string[] =>
  (key.match(/(?:\\.|[^\\.])+/g) ?? []).map(unescapeText);

/** A translation holds while the name is the one it was made for. */
export const currentText = (
  stored: StoredTranslations,
  { key, source }: TranslatableName,
): string | undefined => {
  const own = Object.hasOwn(stored, key) ? stored[key] : undefined;
  return own?.[0] === source ? own[1] : undefined;
};

type ByName = Readonly<Record<string, Translation>>;
/** The translations of one language, arranged for the screens that look names up. */
export interface NameTranslations {
  modules: Readonly<Record<string, Partial<Record<"singular" | "plural", Translation>>>>;
  /** By module and layout or section id. */
  layouts: Readonly<Record<string, ByName>>;
  sections: Readonly<Record<string, ByName>>;
  /** By module and API name. */
  fields: Readonly<Record<string, ByName>>;
  /** By module, field and stored value. */
  picklists: Readonly<Record<string, Readonly<Record<string, ByName>>>>;
  /** By catalogue key. */
  relatedLists: ByName;
}

/** Null when there is nothing to show, so that screens can skip the work altogether. */
export function arrangeTranslations(stored: StoredTranslations): NameTranslations | null {
  type Tree = { [name: string]: Tree | Translation };
  const kinds: Record<NameKind, Tree> = {
    Modules: {},
    Layouts: {},
    Sections: {},
    Fields: {},
    PicklistValues: {},
    RelatedLists: {},
  };
  let any = false;
  for (const [key, translation] of Object.entries(stored)) {
    const [kind, ...path] = keyParts(key);
    const last = path.pop();
    if (!kind || !Object.hasOwn(kinds, kind) || last === undefined) continue;
    let at = kinds[kind as NameKind];
    for (const part of path) {
      if (!Object.hasOwn(at, part))
        // Names such as `__proto__` are ordinary names here.
        Object.defineProperty(at, part, { value: {}, enumerable: true, configurable: true });
      at = at[part] as Tree;
    }
    Object.defineProperty(at, last, { value: translation, enumerable: true, configurable: true });
    any = true;
  }
  if (!any) return null;
  return {
    modules: kinds.Modules,
    layouts: kinds.Layouts,
    sections: kinds.Sections,
    fields: kinds.Fields,
    picklists: kinds.PicklistValues,
    relatedLists: kinds.RelatedLists,
  } as unknown as NameTranslations;
}

export interface TranslationImport {
  id: string;
  language: string;
  fileName: string;
  importedBy: string;
  importedAt: string;
  added: number;
  updated: number;
  removed: number;
  /** Lines that already said what is shown, and names deleted since the export. */
  skipped: number;
  undoneBy: string | null;
  undoneAt: string | null;
}
export interface TranslationSetup {
  enabled: boolean;
  languages: { language: TranslationLanguage; active: boolean; translated: number }[];
  imports: TranslationImport[];
}
/** How many names of each kind of result the details of an import list. */
export const DETAIL_LIMIT = 200;
export interface TranslationImportDetails {
  added: { key: string; text: string }[];
  updated: { key: string; before: string; text: string }[];
  removed: { key: string; before: string }[];
  gone: string[];
}
