"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BesidePageTitle } from "@/components/shell/page-title";
import { SettingsNavigation } from "@/components/shell/settings-navigation";
import { SettingsReturnLink } from "@/components/shell/settings-return-link";
import { hasSettingsFrame } from "./frame-route";
import "./settings-frame.css";

export function SettingsLayoutClient({
  orgSlug,
  children,
}: {
  orgSlug: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const base = `/crm/${orgSlug}/settings`;
  if (pathname === base || pathname === `${base}/`) {
    return <div className="min-h-full bg-bg px-6 py-6 md:px-10 lg:px-14">{children}</div>;
  }

  if (!hasSettingsFrame(orgSlug, pathname)) return children;

  return (
    <div className="settings-frame">
      <SettingsNavigation orgSlug={orgSlug} />
      <div className="settings-card" key={pathname}>
        <div className="settings-page">
          <BesidePageTitle>
            <SettingsReturnLink orgSlug={orgSlug} showIcon={false} />
          </BesidePageTitle>
          {children}
        </div>
      </div>
    </div>
  );
}
