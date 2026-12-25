import sourceEn from "./generated/source-en.json" with { type: "json" };
import sourceTr from "./generated/source-tr.json" with { type: "json" };
import type { UiLanguage } from "./resolve-language";

type Texts = typeof import("./english").english;

/**
 * The browser's side of `catalog-source.ts` (the `imports` of package.json choose between them):
 * the texts the code itself reads come with the code, the whole catalog of a language only when
 * that language is shown (`language.tsx`). A read outside these texts fails the check
 * (`source-texts.test.ts`).
 */
export const english = sourceEn as unknown as Texts;
export const turkish = sourceTr as unknown as Texts;

const whole = new Map<UiLanguage, Texts>();
/** Each of these files hands its texts over by itself (`giveTexts`). */
const load: Record<UiLanguage, () => Promise<unknown>> = {
  en: () => import("./texts-en"),
  tr: () => import("./texts-tr"),
};
const waiting = new Map<UiLanguage, Promise<unknown>>();
const RETRY_AFTER_MS = [1_000, 2_000, 4_000, 8_000];

/**
 * A short break in the connection must not cost the page, with everything typed into it. When the
 * texts do not come at all, a page that already shows the other language goes on with that one.
 */
async function fetchTexts(language: UiLanguage): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await load[language]();
      return;
    } catch (error) {
      const wait = RETRY_AFTER_MS[attempt];
      if (wait === undefined) {
        if (otherTexts(language)) return;
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

export function catalogTexts(language: UiLanguage): Texts {
  return whole.get(language) ?? (language === "tr" ? turkish : english);
}

export function pendingTexts(language: UiLanguage): Promise<unknown> | null {
  if (whole.has(language)) return null;
  const promise = waiting.get(language) ?? fetchTexts(language);
  waiting.set(language, promise);
  // A file that could not be fetched may be asked for again, as any other part of the program.
  promise.catch(() => waiting.delete(language));
  return promise;
}

export function giveTexts(language: UiLanguage, texts: Texts): void {
  whole.set(language, texts);
}

export function otherTexts(language: UiLanguage): UiLanguage | null {
  if (whole.has(language)) return null;
  const other = language === "en" ? "tr" : "en";
  return whole.has(other) ? other : null;
}
