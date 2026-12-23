"use client";

import { formatCurrency, formatDate, formatDateTime } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import type { RecordSegment, Scores } from "@crm/core/records/segmentation";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useFormat } from "@/lib/format-context";
import { homeCurrencyCode } from "@/lib/records/record-format";

const shown = (scores: Scores) => scores.join(" – ");

/** Where the record stands in the published segmentation; nothing until it was counted. */
export function SegmentCard({ module, record }: { module: string; record: RecordData }) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const orgSlug = useOrgSlug();
  const { Segment__s, Recency_Score__s, Frequency_Score__s, Monetary_Score__s } = record.fields;
  const scored = typeof Recency_Score__s === "number";
  const { data } = useQuery({
    // A new score is asked for again.
    queryKey: [
      ...apiKeys.record(orgSlug, module, record.id),
      ...["segment", Segment__s, Recency_Score__s, Frequency_Score__s, Monetary_Score__s],
    ],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `/crm/v2.1/${module}/${record.id}/Segment__s`)) as {
          Segment__s: RecordSegment | null;
        }
      ).Segment__s,
    enabled: scored,
  });
  if (!scored || !data) return null;
  const { details } = data;
  const rows: [string, ReactNode][] = [
    [t("segmentation.segment"), data.label ?? t("segmentation.noSegment")],
    [t("segmentation.scores"), shown(data.scores)],
    ...(data.previous
      ? [[t("segmentation.previous"), shown(data.previous)] as [string, ReactNode]]
      : []),
    ...(details
      ? ([
          [
            t("segmentation.total"),
            formatCurrency(details.total, homeCurrencyCode(format), format),
          ],
          [t("segmentation.lastDay"), formatDate(details.lastDay, format)],
          [
            t("segmentation.count", { module: display.getModulePlural(data.source) }),
            details.count,
          ],
        ] as [string, ReactNode][])
      : []),
    ...(data.countedAt
      ? [
          [t("segmentation.countedAt"), formatDateTime(data.countedAt, format)] as [
            string,
            ReactNode,
          ],
        ]
      : []),
  ];
  return (
    <section aria-label={t("segmentation.section")} className="detail-card space-y-2 p-5">
      <h3 className="detail-section-title">{t("segmentation.section")}</h3>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-1 text-md">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-text-muted">{name}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>
      {!details && <p className="text-sm text-text-muted">{t("segmentation.private")}</p>}
    </section>
  );
}
