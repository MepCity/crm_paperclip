"use client";

import { formatNumber } from "@crm/core/format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { PageHead } from "@/modules/automation-rules/list-parts";
import { PageTabs, panelClass } from "./shared";

/** Every call costs one credit. This installation sets no daily limit, and the page says so. */
export function FunctionCredits({ orgSlug, used }: { orgSlug: string; used: number }) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <section aria-label={t("functions.credits.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="credits" />
      <PageHead title={t("functions.credits.details")} intro={t("functions.credits.intro")} />
      <dl className="max-w-xl divide-y divide-border rounded-md border border-border text-md">
        {(
          [
            ["limit", t("functions.credits.unlimited")],
            ["used", formatNumber(used, format)],
          ] as const
        ).map(([id, value]) => (
          <div key={id} className="flex justify-between gap-4 p-4">
            <dt className="text-text">{t(`functions.credits.${id}`)}</dt>
            <dd className="font-semibold text-text">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
