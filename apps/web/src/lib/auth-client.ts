import type { Translate } from "@/components/auth/validation";
import { type MessageKey, translator } from "@/i18n/catalogs";

export type AuthResult =
  | { ok: true }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> };

type SignUpInput = { name: string; email: string; password: string };
type SignInInput = { email: string; password: string };

const FIELD_ERRORS: Record<string, { field: string; messageKey: MessageKey }> = {
  PASSWORD_TOO_SHORT: { field: "password", messageKey: "app.auth.validation.passwordTooShort" },
  PASSWORD_TOO_LONG: { field: "password", messageKey: "app.auth.validation.passwordTooLong" },
  INVALID_EMAIL: { field: "email", messageKey: "app.auth.validation.invalidEmail" },
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: {
    field: "email",
    messageKey: "app.auth.errors.emailTaken",
  },
};

/** Messages are English unless the form passes its interface translator. */
async function post(
  path: string,
  input: SignUpInput | SignInInput | undefined,
  t: Translate,
): Promise<AuthResult> {
  try {
    const response = await fetch(`/api/auth/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input ?? {}),
    });
    if (response.ok) return { ok: true };
    const body: unknown = await response.json().catch(() => null);
    const error = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const code = typeof error.code === "string" ? error.code : "";
    if (
      path === "sign-in/email" &&
      (code === "INVALID_EMAIL_OR_PASSWORD" || code === "USER_NOT_FOUND")
    ) {
      return { ok: false, message: t("app.auth.errors.invalidCredentials") };
    }
    const fieldError =
      code === "VALIDATION_ERROR" &&
      typeof error.message === "string" &&
      error.message.startsWith("[body.email]")
        ? FIELD_ERRORS.INVALID_EMAIL
        : FIELD_ERRORS[code];
    if (fieldError) {
      const message = t(fieldError.messageKey);
      return { ok: false, message, fieldErrors: { [fieldError.field]: [message] } };
    }
    return { ok: false, message: t("app.auth.errors.requestFailed") };
  } catch {
    return { ok: false, message: t("app.auth.errors.network") };
  }
}

const english: Translate = translator("en");

export const signUp = (input: SignUpInput, t: Translate = english): Promise<AuthResult> =>
  post("sign-up/email", input, t);
export const signIn = (input: SignInInput, t: Translate = english): Promise<AuthResult> =>
  post("sign-in/email", input, t);
export const signOut = (t: Translate = english): Promise<AuthResult> =>
  post("sign-out", undefined, t);
