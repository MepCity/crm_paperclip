"use client";

import { PageTitle } from "@/components/shell/page-title";
import { EmptyState } from "@/components/ui/empty-state";
import { useUiTranslations } from "@/i18n/client-provider";
import { shellPageTitle } from "@/lib/shell-page-title";

/** What the pages for sandboxes and copies say inside a sandbox. */
export function InsideSandbox() {
  const t = useUiTranslations();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <section className="rounded-lg border border-border bg-surface p-6 shadow-xs">
        <EmptyState
          title={t("dataAdmin.sandbox.insideTitle")}
          description={t("dataAdmin.sandbox.insideText")}
        />
      </section>
    </>
  );
}
