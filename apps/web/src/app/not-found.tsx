import { Alert } from "@/components/ui/alert";
import { Link } from "@/components/ui/link";
import { pageTranslations, titleMetadata } from "@/lib/page-language";

export const generateMetadata = titleMetadata("shell.pageNotFound");

export default async function NotFound() {
  const t = await pageTranslations();
  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-4 bg-bg">
      <div className="max-w-md w-full flex flex-col gap-4 items-center text-center">
        <h2 className="text-2xl font-semibold text-text">{t("app.notFound.heading")}</h2>
        <Alert variant="warning" title={t("app.notFound.title")}>
          {t("app.notFound.message")}
        </Alert>
        <Link href="/" variant="primary">
          {t("app.notFound.returnHome")}
        </Link>
      </div>
    </div>
  );
}
