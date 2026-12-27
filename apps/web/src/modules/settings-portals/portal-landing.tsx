"use client";

import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

interface PortalLandingProps {
  onGetStarted: () => void;
}

export function PortalLanding({ onGetStarted }: PortalLandingProps) {
  const t = useUiTranslations();

  return (
    <div id="result" className="space-y-2" data-testid="portal-landing">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <h2
          data-zcqa="CustomerPortalTitle"
          className="text-xl font-semibold text-foreground tracking-tight"
        >
          {t("modules.portals.title")}
        </h2>
        <Link
          href="#help"
          className="text-sm text-primary-hover! hover:underline inline-flex items-center gap-1"
          data-testid="portal-help-link"
        >
          <Icons.file className="size-4" aria-hidden="true" />
          <span>{t("modules.portals.help")}</span>
        </Link>
      </header>

      <p className="text-(length:--text-settings-body) text-text-muted">
        {t("modules.portals.description")}
      </p>

      <Button
        id="client_portal_getStarted"
        data-zcqa="CustomerPortalGettingStartedButton"
        data-testid="get-started-button"
        variant="success"
        onPress={onGetStarted}
      >
        {t("modules.portals.getStarted")}
      </Button>
    </div>
  );
}
