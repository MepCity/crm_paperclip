"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { signIn } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";
import { currentPasswordError, signInEmailError } from "./validation";

export function SignInForm({ next, devLogin = false }: { next: string; devLogin?: boolean }) {
  const router = useRouter();
  const t = useUiTranslations();
  const [remember, setRemember] = useState(true);
  const noteId = useId();

  return (
    <AuthForm
      label={t("app.auth.signInForm")}
      submitLabel={t("app.auth.signIn")}
      validators={{
        email: (value, translate) => signInEmailError(value, devLogin, translate),
        password: currentPasswordError,
      }}
      focusOnRefusal="password"
      onSend={(data) =>
        signIn(
          {
            email: String(data.get("email") ?? "").trim(),
            password: String(data.get("password") ?? ""),
            rememberMe: remember,
          },
          t,
        )
      }
      onDone={() => {
        router.push(next);
        router.refresh();
      }}
    >
      {(field) => (
        <>
          <EntryField
            {...field("email")}
            label={devLogin ? t("app.auth.emailOrUsername") : t("app.auth.email")}
            type={devLogin ? "text" : "email"}
            autoComplete="username"
          />
          <EntryField
            {...field("password")}
            label={t("app.auth.password")}
            type="password"
            autoComplete="current-password"
          />
          <div className="auth-row">
            <Checkbox
              label={t("app.auth.remember")}
              aria-describedby={remember ? undefined : noteId}
              isSelected={remember}
              onChange={setRemember}
            />
            <Link href="/forgot-password" className="auth-link text-sm">
              {t("app.auth.forgotLink")}
            </Link>
            {!remember && (
              <p id={noteId} className="auth-note">
                {t("app.auth.notRemembered")}
              </p>
            )}
          </div>
        </>
      )}
    </AuthForm>
  );
}
