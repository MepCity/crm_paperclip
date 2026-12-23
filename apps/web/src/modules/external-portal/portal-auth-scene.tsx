"use client";

import type { ReactNode } from "react";
import { AuthScene } from "@/components/auth/auth-scene";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePortal } from "./portal-context";

/** The signed-out frame of a customer portal, under the portal's own name. */
export function PortalAuthScene({ children }: { children: ReactNode }) {
  const { portalName, session } = usePortal();
  const t = useUiTranslations();
  return (
    <AuthScene
      name={portalName || session?.portal?.name || t("publicPages.portal.defaultName")}
      tagline={t("publicPages.portal.login.intro")}
    >
      {children}
    </AuthScene>
  );
}
