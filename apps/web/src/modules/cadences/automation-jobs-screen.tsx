"use client";

import { formatDateTime } from "@crm/core/format";
import { useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { interfaceFormat } from "@/modules/setup/interface-format";

interface JobsResponse {
  counts: Record<"queued" | "running" | "failed", number>;
  failed: {
    id: string;
    kind: string;
    attempts: number;
    reason: string | null;
    failedAt: string;
    record: { module: string; recordId: string } | null;
  }[];
}

const KINDS: Record<string, MessageKey> = {
  cadence_step: "modules.cadences.jobs.kinds.cadence_step",
  journey_action: "modules.cadences.jobs.kinds.journey_action",
  activity_reminder: "modules.cadences.jobs.kinds.activity_reminder",
  activity_series: "modules.cadences.jobs.kinds.activity_series",
  automation_run: "modules.cadences.jobs.kinds.automation_run",
  automation_date: "modules.cadences.jobs.kinds.automation_date",
};
const ERRORS: Record<string, MessageKey> = {
  transient: "modules.cadences.jobs.errors.transient",
  lease_expired: "modules.cadences.jobs.errors.lease_expired",
  delivery_unknown: "modules.cadences.jobs.errors.delivery_unknown",
};

/** Counts of the durable queue and every failure an administrator should know about. */
export function AutomationJobsScreen({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const format = interfaceFormat(useFormat());
  const [data, setData] = useState<JobsResponse | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () =>
      apiFetch(orgSlug, "/crm/v2.1/settings/automation_jobs").then(
        (result) => {
          if (!active) return;
          setData(result as JobsResponse);
          setError(false);
        },
        () => active && setError(true),
      );
    void load();
    const timer = setInterval(load, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [orgSlug]);
  if (error)
    return (
      <p role="alert" className="p-6 text-sm text-danger">
        {t("modules.cadences.jobs.loadError")}
      </p>
    );
  if (!data) return <Spinner className="m-6 size-6" />;
  const counts = [
    ["queued", t("modules.cadences.jobs.waiting")],
    ["running", t("modules.cadences.jobs.running")],
    ["failed", t("modules.cadences.jobs.failed")],
  ] as const;
  return (
    <section className="flex flex-col gap-4 p-6">
      <div>
        <h1 className="text-lg font-semibold">{t("modules.cadences.jobs.title")}</h1>
        <p className="text-sm text-text-muted">{t("modules.cadences.jobs.description")}</p>
      </div>
      <dl className="flex gap-3">
        {counts.map(([status, label]) => (
          <div key={status} className="min-w-32 rounded-lg border border-border bg-surface p-4">
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="text-2xl font-bold" data-testid={`jobs-${status}`}>
              {data.counts[status]}
            </dd>
          </div>
        ))}
      </dl>
      {data.failed.length === 0 ? (
        <p className="text-sm text-text-muted">{t("modules.cadences.jobs.noFailures")}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2">{t("modules.cadences.jobs.colWork")}</th>
              <th className="py-2">{t("modules.cadences.jobs.colReason")}</th>
              <th className="py-2">{t("modules.cadences.jobs.colAttempts")}</th>
              <th className="py-2">{t("modules.cadences.jobs.colTime")}</th>
            </tr>
          </thead>
          <tbody>
            {data.failed.map((job) => {
              const name = t(KINDS[job.kind] ?? "modules.cadences.jobs.kinds.other");
              return (
                <tr key={job.id} className="border-b border-border" data-testid="failed-job">
                  <td className="py-2">
                    {job.record ? (
                      <Link
                        href={moduleRecordPath(orgSlug, job.record.module, job.record.recordId)}
                      >
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </td>
                  <td className="py-2">
                    {t(ERRORS[job.reason ?? ""] ?? "modules.cadences.jobs.errors.other")}
                  </td>
                  <td className="py-2">{job.attempts}</td>
                  <td className="py-2">{formatDateTime(job.failedAt, format)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
