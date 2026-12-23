import { redirect } from "next/navigation";
import { AuthTitle } from "@/components/auth/auth-scene";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { Link } from "@/components/ui/link";
import { chosenLanguage } from "@/lib/language-cookie";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { hrefWithNext, readNextParam } from "@/lib/safe-next-path";
import { getSession } from "@/lib/session";

export const generateMetadata = titleMetadata("app.auth.signUpTitle");

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  if (await getSession()) redirect(next);
  const t = await pageTranslations();

  return (
    <>
      <AuthTitle>{t("app.auth.signUpTitle")}</AuthTitle>
      <SignUpForm next={next} chosenLanguage={await chosenLanguage()} />
      <div className="auth-aside">
        <p>
          {t("app.auth.haveAccount")}{" "}
          <Link href={hrefWithNext("/sign-in", next)} className="auth-link">
            {t("app.auth.signInLink")}
          </Link>
        </p>
      </div>
    </>
  );
}
