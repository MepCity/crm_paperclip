"use client";

import { formatDateTime } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { ABM_FIELDS, type RecordAbm } from "@crm/core/records/abm";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useFormat } from "@/lib/format-context";

/** Labels and segments of the account in account-based marketing; nothing when it has none. */
export function AbmCard({ module, record }: { module: string; record: RecordData }) {
  const t = useUiTranslations();
  const format = useFormat();
  const orgSlug = useOrgSlug();
  const permissions = usePermissions();
  const values = ABM_FIELDS.map((name) => record.fields[name] ?? null);
  const { data } = useQuery({
    // A new calculation is asked for again.
    queryKey: [...apiKeys.record(orgSlug, module, record.id), "abm", ...values],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `/crm/v2.1/${module}/${record.id}/ABM__s`)) as {
          ABM__s: RecordAbm | null;
        }
      ).ABM__s,
    enabled: values.some((value) => value !== null),
  });
  if (!data) return null;
  const opens = permissions?.features.abm?.view || permissions?.admin.manageAbm;
  const segments = data.segments.length ? (
    <ul>
      {data.segments.map(({ id, name }) => (
        <li key={id}>
          {opens ? <Link href={`/crm/${orgSlug}/abm/segments/${id}`}>{name}</Link> : name}
        </li>
      ))}
    </ul>
  ) : (
    t("abm.noSegment")
  );
  const rows: [string, ReactNode][] = [
    ...data.techniques.map((technique): [string, ReactNode] => [
      t(`abm.technique.${technique}`),
      data.labels[technique] ?? t("abm.noLabel"),
    ]),
    ...(data.scores ? [[t("abm.scores"), data.scores.join(" – ")] as [string, ReactNode]] : []),
    ...(data.points === null ? [] : [[t("abm.score"), data.points] as [string, ReactNode]]),
    [t("abm.segments"), segments],
    ...(data.countedAt
      ? [[t("abm.countedAt"), formatDateTime(data.countedAt, format)] as [string, ReactNode]]
      : []),
  ];
  return (
    <section aria-label={t("abm.section")} className="detail-card space-y-2 p-5">
      <h3 className="detail-section-title">{t("abm.section")}</h3>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-1 text-md">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-text-muted">{name}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
