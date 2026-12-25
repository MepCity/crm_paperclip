import type { ReactNode } from "react";
import { AuthScene } from "@/components/auth/auth-scene";
import { translator } from "@/i18n/catalogs";
import { PageLanguage } from "@/i18n/language";
import { pageLanguage } from "@/lib/page-language";
import { getSession } from "@/lib/session";
import { APP_NAME } from "../../app-info";

/** Signed-out pages follow the language picked on them, otherwise the visitor's browser. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const language = await pageLanguage();
  const t = translator(language);
  return (
    <PageLanguage language={language}>
      <div lang={language}>
        <AuthScene
          name={APP_NAME}
          tagline={t("app.auth.tagline")}
          languageChoice={!(await getSession())}
        >
          {children}
          <noscript>
            <p className="auth-aside">{t("app.auth.needsScripts")}</p>
          </noscript>
        </AuthScene>
      </div>
    </PageLanguage>
  );
}
