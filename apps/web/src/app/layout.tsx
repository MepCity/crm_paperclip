import type { Metadata } from "next";
import { headers } from "next/headers";
import type { CSSProperties, ReactNode } from "react";
import { DisplayProvider } from "@/components/display/display-provider";
import { wordStyle } from "@/components/display/display-words";
import { ToastProvider } from "@/components/ui/toast";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { displayAttributes, isPersonalPage } from "@/lib/display/model";
import { pageLanguage } from "@/lib/page-language";
import { REQUESTED_PATH_HEADER } from "@/lib/requested-path";
import { getSession } from "@/lib/session";
import { pageDisplaySettings } from "@/server/personal-settings/display";
import { APP_NAME } from "../app-info";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s | ${APP_NAME}`,
  },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const language = await pageLanguage();
  const t = translator(language);
  const user = (await getSession())?.user;
  const settings = user ? await pageDisplaySettings(user.id) : null;
  const words = {
    on: t("display.switchOn"),
    off: t("display.switchOff"),
    required: t("display.requiredWord"),
  };
  // The person's choices stand on the page before it is painted (ADR 0055).
  const personal = isPersonalPage((await headers()).get(REQUESTED_PATH_HEADER) ?? "");
  return (
    <html
      lang={language}
      {...displayAttributes(personal ? settings : null)}
      {...(personal ? { style: wordStyle(words) as CSSProperties } : {})}
    >
      <body>
        <LanguageProvider language={language}>
          <DisplayProvider userId={user?.id ?? null} initial={settings} words={words}>
            <ToastProvider>{children}</ToastProvider>
          </DisplayProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
