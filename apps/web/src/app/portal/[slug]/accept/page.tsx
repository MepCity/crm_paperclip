"use client";

import { AuthTitle } from "@/components/auth/auth-scene";
import { useLinkToken } from "@/components/auth/use-link-token";
import { useUiTranslations } from "@/i18n/client-provider";
import { PortalAuthScene } from "@/modules/external-portal/portal-auth-scene";
import { acceptPortalInvite } from "@/modules/external-portal/portal-client";
import { PortalPasswordForm } from "@/modules/external-portal/portal-password-form";

export default function PortalAcceptPage() {
  const t = useUiTranslations();
  const token = useLinkToken();

  return (
    <PortalAuthScene>
      {token === null ? (
        <>
          <AuthTitle>{t("publicPages.portal.accept.invalidTitle")}</AuthTitle>
          <p data-testid="portal-accept-invalid" className="auth-text">
            {t("publicPages.portal.accept.invalidBody")}
          </p>
        </>
      ) : token ? (
        <>
          <AuthTitle intro={t("publicPages.portal.accept.intro")}>
            {t("publicPages.portal.accept.title")}
          </AuthTitle>
          <PortalPasswordForm
            kind="accept"
            label={t("publicPages.portal.accept.title")}
            submitLabel={t("publicPages.portal.accept.submit")}
            testId="portal-accept-form"
            onSend={(slug, password) => acceptPortalInvite(slug, { token, password })}
          />
        </>
      ) : null}
    </PortalAuthScene>
  );
}
