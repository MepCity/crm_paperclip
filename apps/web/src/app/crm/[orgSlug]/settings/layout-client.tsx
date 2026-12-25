"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SettingsNavigation } from "@/components/shell/settings-navigation";
import { SettingsReturnLink } from "@/components/shell/settings-return-link";

export function SettingsLayoutClient({
  orgSlug,
  children,
}: {
  orgSlug: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const isSetupHome =
    pathname === `/crm/${orgSlug}/settings` || pathname === `/crm/${orgSlug}/settings/`;
  const isModuleDetail = /^\/crm\/[^/]+\/settings\/modules\/[^/]+/.test(pathname);

  // These belong to a module, not to the setup: they fill the page and have their own way back.
  if (/^\/crm\/[^/]+\/settings\/macro(\/|$)/.test(pathname)) return children;

  const back = <SettingsReturnLink orgSlug={orgSlug} />;

  if (isSetupHome) {
    return <div className="min-h-full bg-bg px-6 py-6 md:px-10 lg:px-14">{children}</div>;
  }

  if (isModuleDetail) {
    return (
      <div className="min-h-full p-6">
        {back}
        {children}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-6 bg-bg p-6 md:flex-row">
      <SettingsNavigation orgSlug={orgSlug} />
      <div className="min-w-0 flex-1">
        {back}
        {children}
      </div>
    </div>
  );
}
