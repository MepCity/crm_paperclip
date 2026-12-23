import { isDevLoginEnabled, isPasswordResetAvailable } from "@crm/core";
import { AuthTitle } from "@/components/auth/auth-scene";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { Link } from "@/components/ui/link";
import { pageTranslations, titleMetadata } from "@/lib/page-language";

export const generateMetadata = titleMetadata("app.auth.reset.forgotTitle");

export default async function ForgotPasswordPage() {
  const t = await pageTranslations();
  const available = isPasswordResetAvailable();

  return (
    <>
      <AuthTitle>{t("app.auth.reset.forgotTitle")}</AuthTitle>
      {available ? (
        <ForgotPasswordForm printsLink={isDevLoginEnabled(process.env)} />
      ) : (
        <p className="auth-text">{t("app.auth.reset.noMail")}</p>
      )}
      <div className="auth-aside">
        <p>
          <Link href="/sign-in" className="auth-link">
            {t("app.auth.reset.back")}
          </Link>
        </p>
      </div>
    </>
  );
}
