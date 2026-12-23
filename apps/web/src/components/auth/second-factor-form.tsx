"use client";

import { Button } from "@/components/ui/button";
import { EntryField } from "@/components/ui/entry-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { signInSecondFactor } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";

/** The code after the right password. There is no session before it was accepted. */
export function SecondFactorForm({
  onDone,
  onBack,
}: {
  onDone: () => void;
  /** With the reason when the password has to be entered again. */
  onBack: (reason?: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <>
      <AuthForm
        label={t("security.signIn.title")}
        submitLabel={t("app.auth.signIn")}
        validators={{
          code: (value, translate) => (value.trim() ? null : translate("security.signIn.enter")),
        }}
        focusOnRefusal="code"
        onSend={async (data) => {
          const result = await signInSecondFactor(String(data.get("code") ?? "").trim(), t);
          if (!result.ok && result.linkInvalid) onBack(result.message);
          return result;
        }}
        onDone={onDone}
      >
        {(field) => (
          <>
            <p className="auth-text">{t("security.signIn.text")}</p>
            <EntryField
              {...field("code")}
              label={t("security.account.code")}
              autoComplete="one-time-code"
              description={t("security.account.codeHint")}
            />
          </>
        )}
      </AuthForm>
      <div className="auth-aside">
        <Button variant="ghost" size="sm" onPress={() => onBack()}>
          {t("security.signIn.back")}
        </Button>
      </div>
    </>
  );
}
