import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import type { ActionState } from "@/lib/action";

export type Translate = (key: MessageKey, values?: MessageValues) => string;

/** Without a translator the messages stay English (server code, existing callers). */
export const englishTranslate: Translate = translator("en");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function nameError(value: string, t: Translate = englishTranslate): string | null {
  if (value.trim().length === 0) return t("app.auth.validation.enterName");
  return null;
}

export function emailError(value: string, t: Translate = englishTranslate): string | null {
  const email = value.trim();
  if (email.length === 0) return t("app.auth.validation.enterEmail");
  if (!EMAIL_PATTERN.test(email)) return t("app.auth.validation.invalidEmail");
  return null;
}

export function signInEmailError(
  value: string,
  devLogin: boolean,
  t: Translate = englishTranslate,
): string | null {
  if (devLogin && value.trim().toLowerCase() === "admin") return null;
  return emailError(value, t);
}

export function currentPasswordError(
  value: string,
  t: Translate = englishTranslate,
): string | null {
  if (value.length === 0) return t("app.auth.validation.enterPassword");
  return null;
}

export function newPasswordError(value: string, t: Translate = englishTranslate): string | null {
  if (value.length === 0) return t("app.auth.validation.enterPassword");
  if (value.length < 10) return t("app.auth.validation.passwordTooShort");
  if (value.length > 128) return t("app.auth.validation.passwordTooLong");
  return null;
}

export function authFailureState(result: {
  message: string;
  fieldErrors?: Record<string, string[]>;
}): ActionState {
  if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0) {
    return { status: "error", message: "", fieldErrors: result.fieldErrors };
  }
  return { status: "error", message: result.message };
}
