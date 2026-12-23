import type { PasswordFault } from "@crm/core/security/model";
import type { Translate } from "@/components/auth/validation";
import { type MessageKey, translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";

export type AuthResult =
  /** `secondFactor`: the password was right, and a code is asked for before there is a session. */
  | { ok: true; secondFactor?: boolean }
  | {
      ok: false;
      message: string;
      fieldErrors?: Record<string, string[]>;
      /** A one-time link that was used, has expired or was never valid. */
      linkInvalid?: true;
    };

type SignUpInput = { name: string; email: string; password: string };
type SignInInput = { email: string; password: string; rememberMe?: boolean };
type ResetInput = { token: string; newPassword: string };

const FIELD_ERRORS: Record<string, { field: string; messageKey: MessageKey }> = {
  PASSWORD_TOO_SHORT: { field: "password", messageKey: "app.auth.validation.passwordTooShort" },
  PASSWORD_TOO_LONG: { field: "password", messageKey: "app.auth.validation.passwordTooLong" },
  INVALID_EMAIL: { field: "email", messageKey: "app.auth.validation.invalidEmail" },
};

/** Refusals that name no field. None of them tells whether an account exists. */
const REFUSALS: Record<string, MessageKey> = {
  SIGN_UP_REFUSED: "app.auth.errors.signUpRefused",
  TOO_MANY_ATTEMPTS: "app.auth.errors.tooMany",
  MAIL_NOT_AVAILABLE: "app.auth.reset.noMail",
  SECOND_FACTOR_WRONG: "security.signIn.wrong",
  SECOND_FACTOR_LOCKED: "security.signIn.locked",
};

export const passwordRuleText = (fault: PasswordFault, t: Translate): string =>
  "value" in fault
    ? t(`security.account.demand.${fault.rule}`, { value: fault.value })
    : t(`security.account.demand.${fault.rule}`);

const passwordRulesText = (faults: readonly PasswordFault[], t: Translate): string =>
  `${t("security.account.demands")} ${faults.map((fault) => passwordRuleText(fault, t)).join(" · ")}`;

/** Messages are English unless the form passes its interface translator. */
async function post(path: string, input: object | undefined, t: Translate): Promise<AuthResult> {
  try {
    const response = await fetch(`/api/auth/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input ?? {}),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok)
      return (body as { secondFactor?: unknown } | null)?.secondFactor === true
        ? { ok: true, secondFactor: true }
        : { ok: true };
    const error = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const code = typeof error.code === "string" ? error.code : "";
    if (
      path === "sign-in/email" &&
      (code === "INVALID_EMAIL_OR_PASSWORD" || code === "USER_NOT_FOUND")
    ) {
      return { ok: false, message: t("app.auth.errors.invalidCredentials") };
    }
    if (code === "PASSWORD_RULES" && Array.isArray(error.faults)) {
      const message = passwordRulesText(error.faults as PasswordFault[], t);
      return { ok: false, message, fieldErrors: { password: [message] } };
    }
    if (path === "change-password" && code === "INVALID_PASSWORD") {
      const message = t("security.account.wrong");
      return { ok: false, message, fieldErrors: { currentPassword: [message] } };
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
    if (code === "INVALID_TOKEN" || (path === "reset-password" && code === "USER_NOT_FOUND"))
      return { ok: false, message: t("app.auth.reset.invalid"), linkInvalid: true };
    if (code === "SECOND_FACTOR_EXPIRED")
      return { ok: false, message: t("security.signIn.expired"), linkInvalid: true };
    const refusal = REFUSALS[code] ?? (response.status === 429 && REFUSALS.TOO_MANY_ATTEMPTS);
    if (refusal) return { ok: false, message: t(refusal) };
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
export const signInSecondFactor = (code: string, t: Translate = english): Promise<AuthResult> =>
  post("sign-in/second-factor", { code }, t);
export const changePassword = (
  input: { currentPassword: string; newPassword: string },
  t: Translate = english,
): Promise<AuthResult> => post("change-password", input, t);
export const signOut = (t: Translate = english): Promise<AuthResult> =>
  post("sign-out", undefined, t);

/** Succeeds for an unknown address too; the answer is the same. */
export const requestPasswordReset = (email: string, t: Translate = english): Promise<AuthResult> =>
  post("request-password-reset", { email }, t);
export const resetPassword = (input: ResetInput, t: Translate = english): Promise<AuthResult> =>
  post("reset-password", input, t);

/** Saves the interface language of the signed-in user. Failing is harmless: Settings has it too. */
export async function saveLanguage(language: UiLanguage): Promise<void> {
  await fetch("/api/personal-settings/language", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language }),
  }).catch(() => undefined);
}
