"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthTitle } from "@/components/auth/auth-scene";
import { useLinkToken } from "@/components/auth/use-link-token";
import { emailError } from "@/components/auth/validation";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { PortalAuthScene } from "@/modules/external-portal/portal-auth-scene";
import { completePortalReset, requestPortalReset } from "@/modules/external-portal/portal-client";
import { usePortal } from "@/modules/external-portal/portal-context";
import { portalErrorMessage } from "@/modules/external-portal/portal-messages";
import { PortalPasswordForm } from "@/modules/external-portal/portal-password-form";

export default function PortalResetPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const { canMail } = usePortal();
  const t = useUiTranslations();
  const token = useLinkToken();
  const [isSent, setSent] = useState(false);

  return (
    <PortalAuthScene>
      {token === undefined ? null : token ? (
        <>
          <AuthTitle intro={t("publicPages.portal.reset.intro")}>
            {t("publicPages.portal.reset.title")}
          </AuthTitle>
          <PortalPasswordForm
            kind="reset"
            label={t("publicPages.portal.reset.title")}
            submitLabel={t("publicPages.portal.reset.save")}
            testId="portal-reset-complete-form"
            onSend={(portal, password) => completePortalReset(portal, { token, password })}
          />
        </>
      ) : (
        <>
          {canMail === false ? (
            <>
              <AuthTitle>{t("publicPages.portal.reset.forgotTitle")}</AuthTitle>
              <p className="auth-text" data-testid="portal-reset-unavailable">
                {t("publicPages.portal.reset.noMail")}
              </p>
            </>
          ) : isSent ? (
            <div role="status" data-testid="portal-reset-success">
              <AuthTitle>{t("publicPages.portal.reset.sentTitle")}</AuthTitle>
              <p className="auth-text">{t("publicPages.portal.reset.sentBody")}</p>
            </div>
          ) : (
            <>
              <AuthTitle intro={t("publicPages.portal.reset.forgotIntro")}>
                {t("publicPages.portal.reset.forgotTitle")}
              </AuthTitle>
              <AuthForm
                label={t("publicPages.portal.reset.forgotTitle")}
                submitLabel={t("publicPages.portal.reset.send")}
                testId="portal-reset-request-form"
                submitTestId="portal-reset-submit"
                errorTestId="portal-reset-error"
                validators={{ email: emailError }}
                onSend={async (data) => {
                  try {
                    await requestPortalReset(slug, String(data.get("email") ?? "").trim());
                    return { ok: true };
                  } catch (error) {
                    return {
                      ok: false,
                      message: portalErrorMessage(
                        error,
                        t,
                        "publicPages.portal.errors.sendResetFailed",
                      ),
                    };
                  }
                }}
                onDone={() => setSent(true)}
              >
                {(field) => (
                  <EntryField
                    {...field("email")}
                    id="portal-reset-email"
                    testId="portal-reset-email"
                    label={t("publicPages.portal.login.email")}
                    type="email"
                    autoComplete="username"
                  />
                )}
              </AuthForm>
            </>
          )}
          <div className="auth-aside">
            <p>
              <Link href={`/portal/${encodeURIComponent(slug)}/login`} className="auth-link">
                {t("publicPages.portal.reset.backToSignIn")}
              </Link>
            </p>
          </div>
        </>
      )}
    </PortalAuthScene>
  );
}
