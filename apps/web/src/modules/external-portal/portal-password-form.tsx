"use client";

import { useParams, useRouter } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { EntryField } from "@/components/ui/entry-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePortal } from "./portal-context";
import { portalErrorMessage } from "./portal-messages";

const MIN_LENGTH = 12;

/** Choosing a password with a one-time link: accepting an invitation and resetting. */
export function PortalPasswordForm({
  kind,
  label,
  submitLabel,
  testId,
  onSend,
}: {
  kind: "accept" | "reset";
  label: string;
  submitLabel: string;
  testId: string;
  onSend: (slug: string, password: string) => Promise<unknown>;
}) {
  const slug = useParams<{ slug: string }>()?.slug ?? "";
  const router = useRouter();
  const { refresh } = usePortal();
  const t = useUiTranslations();

  return (
    <AuthForm
      label={label}
      submitLabel={submitLabel}
      testId={testId}
      submitTestId={`portal-${kind}-submit`}
      errorTestId={`portal-${kind}-error`}
      validators={{
        password: (value, translate) =>
          value.length < MIN_LENGTH ? translate("publicPages.portal.password.tooShort") : null,
        confirm: (value, translate, all) =>
          value === all.get("password") ? null : translate("publicPages.portal.password.mismatch"),
      }}
      onSend={async (data) => {
        try {
          await onSend(slug, String(data.get("password") ?? ""));
          await refresh();
          return { ok: true };
        } catch (error) {
          return {
            ok: false,
            message: portalErrorMessage(error, t, "publicPages.portal.errors.linkInvalid"),
          };
        }
      }}
      onDone={() => router.push(`/portal/${encodeURIComponent(slug)}`)}
    >
      {(field) => (
        <>
          <EntryField
            {...field("password")}
            id={`portal-${kind}-password`}
            testId={`portal-${kind}-password`}
            label={t("publicPages.portal.password.newPassword")}
            type="password"
            autoComplete="new-password"
            description={t("publicPages.portal.password.rules")}
          />
          <EntryField
            {...field("confirm")}
            id={`portal-${kind}-confirm`}
            testId={`portal-${kind}-confirm`}
            label={t("publicPages.portal.password.confirmPassword")}
            type="password"
            autoComplete="new-password"
          />
        </>
      )}
    </AuthForm>
  );
}
