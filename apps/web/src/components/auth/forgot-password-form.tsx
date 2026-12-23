"use client";

import { useState } from "react";
import { EntryField } from "@/components/ui/entry-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { requestPasswordReset } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";
import { emailError } from "./validation";

export function ForgotPasswordForm({ printsLink = false }: { printsLink?: boolean }) {
  const t = useUiTranslations();
  const [isSent, setSent] = useState(false);

  if (isSent)
    return (
      <div role="status">
        <p className="auth-text">{t("app.auth.reset.sent")}</p>
        {printsLink && <p className="auth-text">{t("app.auth.reset.devPrinted")}</p>}
      </div>
    );
  return (
    <AuthForm
      label={t("app.auth.reset.forgotTitle")}
      submitLabel={t("app.auth.reset.send")}
      validators={{ email: emailError }}
      onSend={(data) => requestPasswordReset(String(data.get("email") ?? "").trim(), t)}
      onDone={() => setSent(true)}
    >
      {(field) => (
        <>
          <p className="auth-text">{t("app.auth.reset.forgotIntro")}</p>
          <EntryField
            {...field("email")}
            label={t("app.auth.email")}
            type="email"
            autoComplete="username"
          />
        </>
      )}
    </AuthForm>
  );
}
