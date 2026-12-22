"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Form, SubmitButton } from "@/components/ui/form";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { signUp } from "@/lib/auth-client";
import { authFailureState, emailError, nameError, newPasswordError } from "./validation";

export function SignUpForm({ next }: { next: string }) {
  const router = useRouter();
  const t = useUiTranslations();
  const [actionState, setActionState] = useState<ActionState>({ status: "idle" });

  async function submit(formData: FormData) {
    setActionState({ status: "idle" });
    const result = await signUp(
      {
        name: String(formData.get("name") ?? "").trim(),
        email: String(formData.get("email") ?? "").trim(),
        password: String(formData.get("password") ?? ""),
      },
      t,
    );
    if (!result.ok) {
      setActionState(authFailureState(result));
      return;
    }
    router.push(next);
    router.refresh();
  }

  return (
    <Form
      action={submit}
      actionState={actionState}
      validationBehavior="native"
      aria-label={t("app.auth.signUpForm")}
    >
      <TextField
        name="name"
        label={t("app.auth.name")}
        isRequired
        autoComplete="name"
        validate={(value) => nameError(value, t)}
      />
      <TextField
        name="email"
        label={t("app.auth.email")}
        type="email"
        isRequired
        autoComplete="email"
        validate={(value) => emailError(value, t)}
      />
      <TextField
        name="password"
        label={t("app.auth.password")}
        type="password"
        isRequired
        autoComplete="new-password"
        description={t("app.auth.passwordHint")}
        validate={(value) => newPasswordError(value, t)}
      />
      <SubmitButton>{t("app.auth.signUp")}</SubmitButton>
    </Form>
  );
}
