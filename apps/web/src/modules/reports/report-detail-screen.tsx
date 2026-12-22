"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import type { TextReport, TextReportPort } from "./port";
import { reportPath } from "./report-paths";
import { relativeUpdate } from "./updated";

/** A finished table of texts, such as the ads summary. Record reports use `ReportResultScreen`. */
export function ReportDetailScreen({
  orgSlug,
  reportId,
  port,
  initialReport,
  toolbar,
}: {
  orgSlug: string;
  reportId: string;
  port: TextReportPort;
  initialReport?: TextReport | null;
  toolbar?: ReactNode;
}) {
  const t = useUiTranslations();
  const [report, setReport] = useState<TextReport | null>(initialReport ?? null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "error">(
    initialReport !== undefined ? (initialReport ? "ready" : "missing") : "loading",
  );
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(() => {
    let active = true;
    port
      .getReport(reportId)
      .then((row) => {
        if (!active) return;
        setReport(row);
        setNow(Date.now());
        setStatus(row ? "ready" : "missing");
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [port, reportId]);
  useEffect(() => {
    if (initialReport !== undefined) return;
    load();
  }, [load, initialReport]);

  if (status === "loading") return <p role="status">{t("modules.reports.loadingDetail")}</p>;
  if (status === "error") return <p role="alert">{t("modules.reports.errorDetail")}</p>;
  if (status === "missing" || !report) return <p role="alert">{t("modules.reports.notFound")}</p>;

  return (
    <section
      aria-label={t("modules.reports.reportDetail")}
      className="min-h-full bg-bg text-md text-text"
    >
      <header className="flex items-center justify-between gap-4 border-b border-border bg-surface px-3 py-3">
        <div className="flex items-center gap-3">
          <Link href={reportPath(orgSlug)} aria-label={t("modules.reports.backToReports")}>
            <Icons.arrowLeft className="size-4" aria-hidden />
          </Link>
          <h1 className="text-xl font-semibold">{report.name}</h1>
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="icon"
            aria-label={t("modules.reports.refreshReport")}
            onPress={() => load()}
          >
            <Icons.refresh className="size-4" aria-hidden />
          </Button>
          <span className="text-text-muted">{relativeUpdate(report.updatedAt, now, t)}</span>
        </div>
      </header>
      {toolbar && <div className="px-3 py-3">{toolbar}</div>}
      <div className="overflow-x-auto border border-border bg-surface">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-bg">
              {report.headings.map((heading, index) => (
                <th
                  key={heading}
                  scope="col"
                  className={`border-r border-border px-3 py-2 font-semibold last:border-r-0 ${index > 0 ? "text-right" : "text-left"}`}
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr key={row[0]} className="border-b border-border">
                {row.map((value, index) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed column order
                    key={index}
                    className={`border-r border-border px-3 py-3 last:border-r-0 ${index > 0 ? "text-right" : ""}`}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {report.rows.length === 0 && (
          <p className="py-12 text-center text-text-muted">{t("modules.reports.noDataFound")}</p>
        )}
      </div>
    </section>
  );
}
