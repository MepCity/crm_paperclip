"use client";

import { useRouter } from "next/navigation";
import { EntryField } from "@/components/ui/entry-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { UiLanguage } from "@/i18n/resolve-language";
import { saveLanguage, signUp } from "@/lib/auth-client";
import { AuthForm } from "./auth-form";
import { emailError, nameError, newPasswordError } from "./validation";

export function SignUpForm({
  next,
  chosenLanguage,
}: {
  next: string;
  /** The language picked on this browser before signing up; the new account starts in it. */
  chosenLanguage?: UiLanguage;
}) {
  const router = useRouter();
  const t = useUiTranslations();

  return (
    <AuthForm
      label={t("app.auth.signUpForm")}
      submitLabel={t("app.auth.signUp")}
      validators={{ name: nameError, email: emailError, password: newPasswordError }}
      onSend={async (data) => {
        const result = await signUp(
          {
            name: String(data.get("name") ?? "").trim(),
            email: String(data.get("email") ?? "").trim(),
            password: String(data.get("password") ?? ""),
          },
          t,
        );
        if (result.ok && chosenLanguage) await saveLanguage(chosenLanguage);
        return result;
      }}
      onDone={() => {
        router.push(next);
        router.refresh();
      }}
    >
      {(field) => (
        <>
          <EntryField {...field("name")} label={t("app.auth.name")} autoComplete="name" />
          <EntryField
            {...field("email")}
            label={t("app.auth.email")}
            type="email"
            autoComplete="email"
          />
          <EntryField
            {...field("password")}
            label={t("app.auth.password")}
            type="password"
            autoComplete="new-password"
            description={t("app.auth.passwordHint")}
          />
        </>
      )}
    </AuthForm>
  );
}
