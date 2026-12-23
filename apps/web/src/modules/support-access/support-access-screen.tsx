"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

/** Shows the setting and why it stays off; there is nothing behind it (docs/security/support-access.md). */
export function SupportAccessScreen({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const settings = `/crm/${orgSlug}/settings`;
  return (
    <section
      aria-label={t("security.support.title")}
      className="max-w-3xl space-y-4 rounded-lg border border-border bg-surface p-6 text-md shadow-xs"
    >
      <h2 className="text-xl font-semibold text-text">{t("security.support.title")}</h2>
      <p>
        {t("security.support.state")}: <strong>{t("security.support.off")}</strong>
      </p>
      <Alert variant="info">{t("security.support.why")}</Alert>
      <fieldset disabled className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-sm text-text-muted">
          {t("security.support.until")}
          <input type="date" className="rounded border border-border bg-surface-subtle p-2" />
        </label>
        <Button isDisabled>{t("common.actions.save")}</Button>
      </fieldset>
      <h3 className="font-semibold text-text">{t("security.support.helper")}</h3>
      <ol className="list-decimal space-y-1 pl-6">
        <li>{t("security.support.invite")}</li>
        <li>{t("security.support.watch")}</li>
        <li>{t("security.support.end")}</li>
      </ol>
      <p className="flex flex-wrap gap-6">
        <Link href={`${settings}/users`}>{t("security.support.users")}</Link>
        <Link href={`${settings}/profiles`}>{t("security.support.profiles")}</Link>
        <Link href={`${settings}/audit-log`}>{t("security.support.audit")}</Link>
      </p>
    </section>
  );
}
