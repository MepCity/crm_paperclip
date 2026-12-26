import { eq, schema } from "@crm/db";
import { getDb } from "../database";
import { defaultLanguage } from "../default-language";
import { isDevLoginEnabled } from "./dev-login";

/** Lifetime of a reset link. The link also dies with its first use. */
export const PASSWORD_RESET_TTL_SECONDS = 60 * 60;

export interface PasswordResetMail {
  to: string;
  subject: string;
  text: string;
}

/** The seam a mail provider plugs into. Nothing is registered until one is connected. */
export type PasswordResetMailer = (mail: PasswordResetMail) => Promise<void>;

// Pinned to globalThis: Next bundles pages and route handlers apart, and both read this.
const runtime = globalThis as typeof globalThis & {
  [key: symbol]: PasswordResetMailer | undefined;
};
const MAILER = Symbol.for("crm.auth.password-reset-mailer");

export function setPasswordResetMailer(mailer: PasswordResetMailer | null): void {
  runtime[MAILER] = mailer ?? undefined;
}

/**
 * Whether a reset link can reach anybody: through a connected mail provider, or in the server
 * output of a local development machine. Pages say so instead of promising an email.
 */
export function isPasswordResetAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(runtime[MAILER]) || isDevLoginEnabled(env);
}

/** The token travels in the fragment, so it never reaches a server log or a referrer. */
export function passwordResetLink(appUrl: string, token: string): string {
  return `${new URL(appUrl).origin}/reset-password#t=${token}`;
}

const TEXTS = {
  en: {
    subject: "Reset your Arslanlı CRM password",
    lead: "A new password was requested for your Arslanlı CRM account.",
    action:
      "Open the link below to choose one. It works once and expires after 1 hour. If you did not ask for this, ignore this message; your password stays the same.",
  },
  tr: {
    subject: "Arslanlı CRM parolanızı sıfırlayın",
    lead: "Arslanlı CRM hesabınız için yeni parola istendi.",
    action:
      "Yeni parolanızı seçmek için aşağıdaki bağlantıyı açın. Bağlantı bir kez kullanılabilir ve 1 saat sonra geçersiz olur. Bu isteği siz yapmadıysanız bu iletiyi yok sayın; parolanız değişmez.",
  },
} as const;

export function buildPasswordResetMail(input: {
  to: string;
  link: string;
  language: string;
}): PasswordResetMail {
  const t = input.language === "tr" ? TEXTS.tr : TEXTS.en;
  return { to: input.to, subject: t.subject, text: `${t.lead}\n\n${t.action}\n\n${input.link}\n` };
}

export async function deliverPasswordReset(
  user: { id: string; email: string },
  token: string,
  appUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const link = passwordResetLink(appUrl, token);
  const mailer = runtime[MAILER];
  if (mailer) {
    const [row] = await getDb()
      .select({ language: schema.users.uiLanguage })
      .from(schema.users)
      .where(eq(schema.users.id, user.id));
    await mailer(
      buildPasswordResetMail({
        to: user.email,
        link,
        language: row?.language ?? defaultLanguage(),
      }),
    );
    return;
  }
  // Only a development server on a loopback address prints the link.
  if (isDevLoginEnabled(env)) console.info(`dev: password reset link: ${link}`);
}
