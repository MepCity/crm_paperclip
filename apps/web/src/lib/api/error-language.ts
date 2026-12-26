import type { AppError, ErrorCode, FieldErrors, ValidationError } from "@crm/core/errors";
import { catalog, type MessageKey, translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import { type ErrorLocalizer, INTERNAL_ERROR_MESSAGE } from "./wire/errors";

/** Whether the catalog has a text of its own; every language has the same keys. */
const known = (part: "messages" | "codes", key: string, language: UiLanguage) =>
  Object.hasOwn(catalog(language).messages.serverErrors[part], key);

/** Days reach a message as the store keeps them; people read them the way of their language. */
const readableDays = (values: Readonly<Record<string, string | number>> = {}) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
      return [name, day ? `${day[3]}.${day[2]}.${day[1]}` : value];
    }),
  );

/**
 * Server errors reach the user in their interface language through keys, never by translating
 * English sentences. English keeps the original wording. A message without a key falls back to
 * the localized text of its error code, so a Turkish user never sees an English sentence.
 */
export function localizedErrorMessage(error: AppError, language: UiLanguage): string {
  if (language === "en") return error.message;
  const t = translator(language);
  if (error.messageKey && known("messages", error.messageKey, language))
    return t(
      `serverErrors.messages.${error.messageKey}` as MessageKey,
      readableDays(error.messageValues),
    );
  return t(codeKey(error.code, language));
}

export function localizedFieldErrors(error: ValidationError, language: UiLanguage): FieldErrors {
  if (language === "en") return error.fieldErrors;
  const t = translator(language);
  const result = Object.create(null) as FieldErrors;
  for (const [field, list] of Object.entries(error.fieldErrors)) {
    result[field] = list.map((_, index) => {
      const text = error.fieldErrorTexts?.[field]?.[index];
      return text && known("messages", text.key, language)
        ? t(`serverErrors.messages.${text.key}` as MessageKey, readableDays(text.values))
        : t("serverErrors.field.invalid");
    });
  }
  // An object without a prototype cannot be the answer of a server action.
  return { ...result };
}

function codeKey(code: ErrorCode, language: UiLanguage): MessageKey {
  return (
    known("codes", code, language) ? `serverErrors.codes.${code}` : "serverErrors.codes.internal"
  ) as MessageKey;
}

export function errorLocalizer(language: UiLanguage): ErrorLocalizer {
  return {
    message: (error) => localizedErrorMessage(error, language),
    fields: (error) => localizedFieldErrors(error, language),
    internal:
      language === "en"
        ? INTERNAL_ERROR_MESSAGE
        : translator(language)("serverErrors.codes.internal"),
  };
}
