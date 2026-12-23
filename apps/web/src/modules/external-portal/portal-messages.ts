import { english, type MessageKey, type MessageValues } from "@/i18n/catalogs";
import { optionTexts } from "@/i18n/name-translations";
import type { UiLanguage } from "@/i18n/resolve-language";
import type { PortalValueNames } from "./types";

/** What a list value of a record is called: a changed name as typed, a built-in one translated. */
export function portalValueText(
  names: PortalValueNames | undefined,
  language: UiLanguage,
  module: string,
  field: string,
  value: string,
): string {
  const displayValue = names?.[module]?.[field]?.[value] ?? value;
  const option = { storedValue: value, displayValue };
  return optionTexts(null, language, module, field)?.(option) ?? displayValue;
}

type Translate = (key: MessageKey, values?: MessageValues) => string;

/** The portal API answers in English; known answers are shown in the portal's language. */
const SERVER_MESSAGES: Record<string, MessageKey> = {
  "Invalid email or password.": "publicPages.portal.errors.invalidCredentials",
  "This link is no longer valid.": "publicPages.portal.errors.linkInvalid",
  "Too many requests. Try again later.": "publicPages.portal.errors.tooManyRequests",
  "Sign in to continue.": "publicPages.portal.errors.signInToContinue",
  "Portal not found.": "publicPages.portal.errors.portalNotFound",
  "Not found.": "publicPages.portal.errors.notFound",
  "Check the highlighted fields.": "publicPages.portal.errors.checkFields",
  "Invalid request.": "publicPages.portal.errors.invalidRequest",
  "Invalid request body.": "publicPages.portal.errors.invalidRequest",
  "Request too large.": "publicPages.portal.errors.invalidRequest",
  "Content type must be application/json.": "publicPages.portal.errors.invalidRequest",
  "Portal unavailable.": "publicPages.portal.errors.unavailable",
  "Something went wrong.": "publicPages.portal.errors.unexpected",
  "Invalid request origin.": "publicPages.portal.errors.invalidOrigin",
  "The current password is incorrect.": "publicPages.portal.errors.currentPasswordIncorrect",
  "Use at least 10 characters.": "publicPages.portal.errors.passwordTooShort",
  "Use at most 128 characters.": "publicPages.portal.errors.passwordTooLong",
  "The password cannot be your email address.": "publicPages.portal.errors.passwordEqualsEmail",
  "This password is too common. Choose another one.": "publicPages.portal.errors.passwordTooCommon",
};

export function portalErrorMessage(error: unknown, t: Translate, fallback: MessageKey): string {
  if (!(error instanceof Error) || !error.message) return t(fallback);
  const known = SERVER_MESSAGES[error.message];
  if (known) return t(known);
  const status = /^Request failed with status (\d+)$/.exec(error.message)?.[1];
  if (status) return t("publicPages.portal.errors.requestFailed", { status });
  return error.message;
}

const MODULES = ["Contacts", "Accounts", "Deals", "Cases", "Quotes", "Invoices"] as const;

/** Portal module names follow the metadata catalog; an unknown name is shown as given. */
export function portalModuleLabel(module: string, t: Translate): string {
  return (MODULES as readonly string[]).includes(module)
    ? t(`metadata.modules.${module}.plural` as MessageKey)
    : module;
}

const FIELD_KEYS = new Set(Object.keys(english.metadata.fields));

/** Field API names read as words; in Turkish the metadata catalog names the known ones. */
export function portalFieldLabel(apiName: string, t: Translate, language: UiLanguage) {
  return language === "tr" && FIELD_KEYS.has(apiName)
    ? t(`metadata.fields.${apiName}` as MessageKey)
    : apiName.replace(/_/g, " ");
}
