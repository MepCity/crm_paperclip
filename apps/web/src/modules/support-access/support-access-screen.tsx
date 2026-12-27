"use client";

import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

/** A setting of the reference with nobody behind it here (docs/security/support-access.md). */
export function SupportAccessScreen() {
  const t = useUiTranslations();
  return (
    <section
      aria-label={t("security.support.title")}
      className="settings-support-access flex flex-col gap-4 text-(length:--text-settings-body)"
    >
      <div>
        <h2 className="text-xl font-semibold text-text">{t("security.support.title")}</h2>
        <p className="mt-1 text-text-muted">{t("security.support.intro")}</p>
      </div>
      <fieldset disabled className="min-w-0">
        <label className="flex flex-wrap items-center gap-x-4 gap-y-2 text-text">
          {t("security.support.until")}
          <input
            type="date"
            className="w-(--size-settings-support-date) min-w-0 max-w-full rounded-md border border-border bg-surface-subtle p-2 text-text-muted"
          />
        </label>
      </fieldset>
      <footer className="settings-support-footer">
        <Button isDisabled className="data-disabled:text-text-strong!">
          {t("common.actions.save")}
        </Button>
      </footer>
    </section>
  );
}
