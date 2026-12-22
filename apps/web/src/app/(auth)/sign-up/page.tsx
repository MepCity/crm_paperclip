import { redirect } from "next/navigation";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { Link } from "@/components/ui/link";
import { pageTranslations } from "@/lib/page-language";
import { hrefWithNext, readNextParam } from "@/lib/safe-next-path";
import { getSession } from "@/lib/session";

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  if (await getSession()) redirect(next);
  const t = await pageTranslations();

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold text-text">{t("app.auth.signUpTitle")}</h2>
      <SignUpForm next={next} />
      <p className="text-sm text-text-muted">
        {t("app.auth.haveAccount")}{" "}
        <Link href={hrefWithNext("/sign-in", next)} className="underline">
          {t("app.auth.signInLink")}
        </Link>
      </p>
    </div>
  );
}
