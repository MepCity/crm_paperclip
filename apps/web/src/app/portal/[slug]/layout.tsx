import type { Metadata } from "next";
import { headers } from "next/headers";
import type React from "react";
import { cache } from "react";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { chosenLanguage } from "@/lib/language-cookie";
import { PortalProvider } from "@/modules/external-portal/portal-context";
import { portalLanguage, readPortalFace } from "@/modules/external-portal/portal-language";
import { PortalShell } from "@/modules/external-portal/portal-shell";
import { getPortalMailer } from "@/server/portals";

// One portal lookup per request, shared by the metadata and the layout.
const portalFor = cache(async (slug: string) => {
  const face = await readPortalFace(slug);
  const acceptLanguage = (await headers()).get("accept-language");
  return { ...face, language: portalLanguage(face, acceptLanguage, await chosenLanguage()) };
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { name, language } = await portalFor((await params).slug);
  const t = translator(language);
  return {
    // The portal belongs to the customer: its tab does not carry the product's name.
    title: { absolute: name ?? t("publicPages.portal.metaTitle") },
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
  const { name, language } = await portalFor(slug);

  return (
    <LanguageProvider language={language}>
      <PortalProvider slug={slug} portalName={name} canMail={getPortalMailer().connected}>
        <PortalShell>{children}</PortalShell>
      </PortalProvider>
    </LanguageProvider>
  );
}
