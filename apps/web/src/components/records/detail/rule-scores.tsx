"use client";

import type { RecordData } from "@crm/core/records";
import { useQuery } from "@tanstack/react-query";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

interface EntityScore {
  Scoring_Rule: { id: string; name: string; active: boolean };
  Score: number;
}

/** What each scoring rule gave the record; nothing until a rule has scored it. */
export function RuleScores({ module, record }: { module: string; record: RecordData }) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const { Score, Positive_Score, Negative_Score } = record.fields;
  const scored = typeof Score === "number";
  const { data } = useQuery({
    // A new score is asked for again.
    queryKey: [
      ...apiKeys.record(orgSlug, module, record.id),
      "scores",
      Score,
      Positive_Score,
      Negative_Score,
    ],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `/crm/v2.1/${module}/${record.id}/Entity_Scores__s`)) as {
          Entity_Scores__s: EntityScore[];
        }
      ).Entity_Scores__s,
    enabled: scored,
  });
  if (!scored || !data?.length) return null;
  return (
    <section
      aria-label={t("scoring.byRule")}
      className="detail-card space-y-2 p-5"
      data-rule-scores
    >
      <h3 className="detail-section-title">{t("scoring.byRule")}</h3>
      <ul className="space-y-1 text-md text-text">
        {data.map(({ Scoring_Rule: { id, name, active }, Score: points }) => (
          <li key={id} className="flex gap-3">
            <span className="w-12 text-right tabular-nums">{points}</span>
            <span>{active ? name : t("scoring.byRuleOff", { name })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
