"use client";

import { useEffect, useState } from "react";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { resetPassword } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";
import { useLinkToken } from "./use-link-token";
import { newPasswordError } from "./validation";

export function ResetPasswordForm() {
  const t = useUiTranslations();
  const token = useLinkToken();
  const [state, setState] = useState<"open" | "done" | "invalid">("open");

  useEffect(() => {
    if (token === null) setState("invalid");
  }, [token]);

  if (state === "done")
    return (
      <div role="status">
        <p className="auth-text">{t("app.auth.reset.done")}</p>
        <p className="auth-text">
          <Link href="/sign-in" className="auth-link">
            {t("app.auth.signInLink")}
          </Link>
        </p>
      </div>
    );
  if (state === "invalid")
    return (
      <div role="alert">
        <p className="auth-text">{t("app.auth.reset.invalid")}</p>
        <p className="auth-text">
          <Link href="/forgot-password" className="auth-link">
            {t("app.auth.reset.again")}
          </Link>
        </p>
      </div>
    );
  return (
    <AuthForm
      label={t("app.auth.reset.title")}
      submitLabel={t("app.auth.reset.save")}
      validators={{ password: newPasswordError }}
      onSend={async (data) => {
        const result = await resetPassword(
          { token: token ?? "", newPassword: String(data.get("password") ?? "") },
          t,
        );
        if (!result.ok && result.linkInvalid) setState("invalid");
        return result;
      }}
      onDone={() => setState("done")}
    >
      {(field) => (
        <>
          <p className="auth-text">{t("app.auth.reset.intro")}</p>
          <EntryField
            {...field("password")}
            label={t("app.auth.reset.newPassword")}
            type="password"
            autoComplete="new-password"
            description={t("app.auth.passwordHint")}
          />
        </>
      )}
    </AuthForm>
  );
}
