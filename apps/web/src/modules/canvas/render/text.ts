import type { CanvasText } from "@crm/core/canvas/model";
import type { UiLanguage } from "@/i18n/resolve-language";

/** Apart from the renderer: the standard form asks for it without drawing a design. */
export const textIn = (text: CanvasText, language: UiLanguage): string =>
  text[language] || text.text;
