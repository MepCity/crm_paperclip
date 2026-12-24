"use client";

import { type FormatOptions, formatDateTime } from "@crm/core/format";
import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";

interface UpcomingRun {
  id: string;
  ruleName: string;
  dueAt: string;
  actions: readonly string[];
}

/** The scheduled actions of workflow rules that wait for a record. */
export function UpcomingActions({
  module,
  recordId,
  format,
}: {
  module: string;
  recordId: string;
  format: FormatOptions;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const query = useQuery({
    queryKey: ["automation", orgSlug, "upcoming", module, recordId],
    queryFn: async () =>
      (
        (await apiFetch(
          orgSlug,
          `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/upcoming_actions`,
        )) as { upcoming_actions: readonly UpcomingRun[] }
      ).upcoming_actions,
    // Every change of the record can add or take away an action.
    gcTime: 0,
  });
  return (
    <section
      aria-label={t("recordTools.timeline.upcoming")}
      className="mx-3 mb-3 rounded-md border border-panel-border bg-surface-muted px-4 py-3 text-md"
    >
      {query.isError ? (
        <Alert variant="danger">{t("recordTools.timeline.upcomingFailed")}</Alert>
      ) : !query.data ? (
        <Spinner label={t("common.loading")} />
      ) : query.data.length === 0 ? (
        <p className="text-text-muted">{t("recordTools.timeline.upcomingEmpty")}</p>
      ) : (
        <ol className="divide-y divide-border">
          {query.data.map((run) => (
            <li key={run.id} className="flex flex-wrap gap-x-4 py-2 first:pt-0 last:pb-0">
              <time dateTime={run.dueAt} className="w-44 shrink-0 text-text-muted">
                {formatDateTime(run.dueAt, format)}
              </time>
              <span className="min-w-0 flex-1">
                <span className="font-semibold text-text">
                  {run.actions.map((kind) => t(`automation.kind.${kind}` as MessageKey)).join(", ")}
                </span>
                <span className="block text-sm text-text-muted">
                  {t("recordTools.timeline.byRule", { rule: run.ruleName })}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
