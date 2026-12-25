import type { UiLanguage } from "./resolve-language";

export { english } from "./english";
export { turkish } from "./turkish";

import { english } from "./english";
import { turkish } from "./turkish";

/** Where the texts come from: here, on the server and in tests, both languages are at hand. */
export function catalogTexts(language: UiLanguage) {
  return language === "tr" ? turkish : english;
}

/** Nothing to wait for; in the browser (`catalog-source.browser.ts`) there may be. */
export function pendingTexts(_language: UiLanguage): Promise<unknown> | null {
  return null;
}

export function giveTexts(_language: UiLanguage, _texts: typeof english): void {}

/** The language to answer in when a text of `_language` is not at hand. */
export function otherTexts(_language: UiLanguage): UiLanguage | null {
  return null;
}
