"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { signIn } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";
import { SecondFactorForm } from "./second-factor-form";
import { currentPasswordError, signInEmailError } from "./validation";

export function SignInForm({ next, devLogin = false }: { next: string; devLogin?: boolean }) {
  const router = useRouter();
  const t = useUiTranslations();
  const [remember, setRemember] = useState(true);
  const noteId = useId();
  const [halfway, setHalfway] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const enter = () => {
    router.push(next);
    router.refresh();
  };

  if (halfway)
    return (
      <SecondFactorForm
        onDone={enter}
        onBack={(reason) => {
          setNotice(reason ?? null);
          setHalfway(false);
        }}
      />
    );
  return (
    <AuthForm
      label={t("app.auth.signInForm")}
      submitLabel={t("app.auth.signIn")}
      validators={{
        email: (value, translate) => signInEmailError(value, devLogin, translate),
        password: currentPasswordError,
      }}
      focusOnRefusal="password"
      onSend={async (data) => {
        setNotice(null);
        const result = await signIn(
          {
            email: String(data.get("email") ?? "").trim(),
            password: String(data.get("password") ?? ""),
            rememberMe: remember,
          },
          t,
        );
        if (result.ok && result.secondFactor) setHalfway(true);
        return result;
      }}
      onDone={(result) => {
        if (!result.secondFactor) enter();
      }}
    >
      {(field) => (
        <>
          {notice && <Alert variant="danger">{notice}</Alert>}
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
