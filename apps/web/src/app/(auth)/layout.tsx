import type { ReactNode } from "react";
import { CenteredCardFrame } from "@/components/centered-card-frame";
import { LanguageProvider } from "@/i18n/client-provider";
import { pageLanguage } from "@/lib/page-language";
import { APP_NAME } from "../../app-info";

/** Signed-out pages have no saved language: they follow the visitor's browser. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const language = await pageLanguage();
  return (
    <LanguageProvider language={language}>
      <div lang={language}>
        <CenteredCardFrame title={APP_NAME}>{children}</CenteredCardFrame>
      </div>
    </LanguageProvider>
  );
}
