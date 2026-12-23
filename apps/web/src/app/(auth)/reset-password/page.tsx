import { AuthTitle } from "@/components/auth/auth-scene";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { pageTranslations, titleMetadata } from "@/lib/page-language";

export const generateMetadata = titleMetadata("app.auth.reset.title");

export default async function ResetPasswordPage() {
  const t = await pageTranslations();
  return (
    <>
      <AuthTitle>{t("app.auth.reset.title")}</AuthTitle>
      <ResetPasswordForm />
    </>
  );
}
