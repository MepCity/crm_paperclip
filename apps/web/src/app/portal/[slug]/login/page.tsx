"use client";

import { useParams, useRouter } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthTitle } from "@/components/auth/auth-scene";
import { emailError } from "@/components/auth/validation";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { portalNextPath } from "@/lib/safe-next-path";
import { PortalAuthScene } from "@/modules/external-portal/portal-auth-scene";
import { loginPortal } from "@/modules/external-portal/portal-client";
import { usePortal } from "@/modules/external-portal/portal-context";
import { portalErrorMessage } from "@/modules/external-portal/portal-messages";

export default function PortalLoginPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const router = useRouter();
  const { refresh } = usePortal();
  const t = useUiTranslations();

  return (
    <PortalAuthScene>
      <AuthTitle>{t("publicPages.portal.login.title")}</AuthTitle>
      <AuthForm
        label={t("publicPages.portal.login.title")}
        submitLabel={t("publicPages.portal.login.submit")}
        testId="portal-login-form"
        submitTestId="portal-login-submit"
        errorTestId="portal-login-error"
        validators={{
          email: emailError,
          password: (value, translate) =>
            value ? null : translate("publicPages.portal.login.enterPassword"),
        }}
        focusOnRefusal="password"
        onSend={async (data) => {
          try {
            await loginPortal(slug, {
              email: String(data.get("email") ?? "").trim(),
              password: String(data.get("password") ?? ""),
            });
            await refresh();
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              message: portalErrorMessage(error, t, "publicPages.portal.errors.invalidCredentials"),
            };
          }
        }}
        onDone={() => {
          const next = new URLSearchParams(window.location.search).get("next");
          router.push(portalNextPath(next, slug));
        }}
      >
        {(field) => (
          <>
            <EntryField
              {...field("email")}
              id="portal-login-email"
              testId="portal-login-email"
              label={t("publicPages.portal.login.email")}
              type="email"
              autoComplete="username"
            />
            <EntryField
              {...field("password")}
              id="portal-login-password"
              testId="portal-login-password"
              label={t("publicPages.portal.login.password")}
              type="password"
              autoComplete="current-password"
            />
            <div className="auth-row">
              <Link
                href={`/portal/${encodeURIComponent(slug)}/reset`}
                className="auth-link text-sm"
                data-testid="portal-forgot-password-link"
              >
                {t("publicPages.portal.login.forgotPassword")}
              </Link>
            </div>
          </>
        )}
      </AuthForm>
    </PortalAuthScene>
  );
}
