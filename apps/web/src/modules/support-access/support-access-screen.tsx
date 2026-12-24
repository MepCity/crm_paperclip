"use client";

import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

/** A setting of the reference with nobody behind it here (docs/security/support-access.md). */
export function SupportAccessScreen() {
  const t = useUiTranslations();
  return (
    <section
      aria-label={t("security.support.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 text-md shadow-xs"
    >
      <h2 className="text-xl font-semibold text-text">{t("security.support.title")}</h2>
      <p className="text-text-muted">{t("security.support.intro")}</p>
      <fieldset disabled className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-sm text-text-muted">
          {t("security.support.until")}
          <input type="date" className="rounded border border-border bg-surface-subtle p-2" />
        </label>
        <Button isDisabled>{t("common.actions.save")}</Button>
      </fieldset>
    </section>
  );
}
