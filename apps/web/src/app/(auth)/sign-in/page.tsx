import { isDevLoginEnabled } from "@crm/core";
import { redirect } from "next/navigation";
import { AuthTitle } from "@/components/auth/auth-scene";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Link } from "@/components/ui/link";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { hrefWithNext, readNextParam } from "@/lib/safe-next-path";
import { getSession } from "@/lib/session";

export const generateMetadata = titleMetadata("app.auth.signInTitle");

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  if (await getSession()) redirect(next);
  const t = await pageTranslations();
  const devLogin = isDevLoginEnabled(process.env);

  return (
    <>
      <AuthTitle>{t("app.auth.signInTitle")}</AuthTitle>
      <SignInForm next={next} devLogin={devLogin} />
      <div className="auth-aside">
        <p>
          {t("app.auth.noAccount")}{" "}
          <Link href={hrefWithNext("/sign-up", next)} className="auth-link">
            {t("app.auth.signUpLink")}
          </Link>
        </p>
        {devLogin && <p>{t("app.auth.devLoginHint")}</p>}
      </div>
    </>
  );
}
