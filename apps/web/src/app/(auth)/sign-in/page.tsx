import { isDevLoginEnabled } from "@crm/core";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Link } from "@/components/ui/link";
import { pageTranslations } from "@/lib/page-language";
import { hrefWithNext, readNextParam } from "@/lib/safe-next-path";
import { getSession } from "@/lib/session";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  if (await getSession()) redirect(next);
  const t = await pageTranslations();

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold text-text">{t("app.auth.signInTitle")}</h2>
      <SignInForm next={next} devLogin={isDevLoginEnabled(process.env)} />
      {isDevLoginEnabled(process.env) && (
        <p className="text-sm text-text-muted">{t("app.auth.devLoginHint")}</p>
      )}
      <p className="text-sm text-text-muted">
        {t("app.auth.noAccount")}{" "}
        <Link href={hrefWithNext("/sign-up", next)} className="underline">
          {t("app.auth.signUpLink")}
        </Link>
      </p>
    </div>
  );
}
