import type { Metadata } from "next";
import { headers } from "next/headers";
import type React from "react";
import { cache } from "react";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { PortalProvider } from "@/modules/external-portal/portal-context";
import { portalLanguage } from "@/modules/external-portal/portal-language";
import { PortalShell } from "@/modules/external-portal/portal-shell";

// One portal lookup per request, shared by the metadata and the layout.
const languageFor = cache(async (slug: string) =>
  portalLanguage(slug, (await headers()).get("accept-language")),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const t = translator(await languageFor((await params).slug));
  return {
    title: t("publicPages.portal.metaTitle"),
    description: t("publicPages.portal.metaDescription"),
  };
}

export default async function PortalSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const language = await languageFor(slug);

  return (
    <LanguageProvider language={language}>
      <PortalProvider slug={slug}>
        <PortalShell>{children}</PortalShell>
      </PortalProvider>
    </LanguageProvider>
  );
}
