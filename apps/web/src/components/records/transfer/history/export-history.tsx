"use client";

import { addDays, formatDateTime, startOfZonedDay, zonedDay } from "@crm/core/format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { controlClass } from "@/modules/automation-rules/controls";
import {
  type ExportHistoryProps,
  type ExportJob,
  LOST_FILE_KEYS,
  reasonMessage,
  TRANSFER_MODULES,
} from "./types";

const STATUS_COLOR = {
  running: "bg-text-muted",
  completed: "bg-success",
  failed: "bg-danger",
} as const;
const STATUS_KEYS = {
  running: "records.transfer.statusRunning",
  completed: "records.transfer.statusCompleted",
  failed: "records.transfer.statusFailed",
} as const satisfies Record<ExportJob["status"], MessageKey>;

const PERIODS = ["today", "week", "month"] as const;
type Period = (typeof PERIODS)[number];
const startOf = (period: Period, timeZone: string) => {
  const today = zonedDay(new Date(), timeZone);
  return startOfZonedDay(addDays(today, -{ today: 0, week: 6, month: 29 }[period]), timeZone);
};

export function ExportHistory({
  jobs,
  loading,
  downloadHref,
  onRetry,
  moduleLabel,
  canExport = () => true,
}: ExportHistoryProps) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [filtering, setFiltering] = useState(false);
  const [user, setUser] = useState("");
  const [module, setModule] = useState("");
  const [period, setPeriod] = useState<Period | "">("");
  const modules = useWithMadeModules(TRANSFER_MODULES);
  if (loading) return <Skeleton variant="block" />;

  const users = [...new Map(jobs.map(({ createdBy }) => [createdBy.id, createdBy.name]))];
  const from = period && startOf(period, orgFormat.timeZone);
  const shown = jobs.filter(
    (job) =>
      (!user || job.createdBy.id === user) &&
      (!module || job.module === module) &&
      (!from || Date.parse(job.createdAt) >= from),
  );
  const toggle = () => {
    setFiltering(!filtering);
    setUser("");
    setModule("");
    setPeriod("");
  };

  return (
    <section
      aria-label={t("records.transfer.exportHistoryTitle")}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-text-strong">
          {t("records.transfer.exportHistoryTitle")}
          <Icons.info className="size-4 text-text-muted" aria-hidden />
        </h2>
        <Button variant="ghost" size="settings" className="gap-1.5 text-primary!" onPress={toggle}>
          {t(filtering ? "records.transfer.clearFilter" : "records.transfer.applyFilter")}
          <Icons.filter className="size-4" aria-hidden />
        </Button>
      </div>
      <p className="text-sm text-text-muted">{t("records.transfer.exportKept")}</p>
      {filtering && (
        <div className="flex flex-wrap gap-3">
          <select
            aria-label={t("records.transfer.filterUser")}
            className={controlClass}
            value={user}
            onChange={(event) => setUser(event.target.value)}
          >
            <option value="">{t("records.transfer.filterUser")}</option>
            {users.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label={t("records.transfer.moduleLabel")}
            className={controlClass}
            value={module}
            onChange={(event) => setModule(event.target.value)}
          >
            <option value="">{t("records.transfer.allModules")}</option>
            {modules.map((id) => (
              <option key={id} value={id}>
                {moduleLabel(id)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("records.transfer.exportColTime")}
            className={controlClass}
            value={period}
            onChange={(event) => setPeriod(event.target.value as Period | "")}
          >
            <option value="">{t("records.transfer.anyTime")}</option>
            {PERIODS.map((id) => (
              <option key={id} value={id}>
                {t(`records.transfer.periods.${id}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      <Table>
        <TableHeader>
          <tr>
            <TableHead>{t("records.transfer.moduleLabel")}</TableHead>
            <TableHead>{t("records.transfer.exportColBy")}</TableHead>
            <TableHead>{t("records.transfer.exportColTime")}</TableHead>
            <TableHead>{t("records.transfer.exportColCount")}</TableHead>
            <TableHead>{t("records.transfer.exportColStatus")}</TableHead>
          </tr>
        </TableHeader>
        <TableBody
          columnCount={5}
          emptyMessage={t(
            jobs.length ? "records.transfer.exportNoMatch" : "records.transfer.exportEmpty",
          )}
        >
          {shown.map((j) => (
            <TableRow key={j.id}>
              <TableCell>{moduleLabel(j.module)}</TableCell>
              <TableCell>
                <span className="flex items-center gap-2">
                  <UserAvatarPlaceholder />
                  {j.createdBy.name}
                </span>
              </TableCell>
              <TableCell>{formatDateTime(j.createdAt, orgFormat)}</TableCell>
              <TableCell>{j.rowCount}</TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2">
                    <span
                      className={`size-2 shrink-0 rounded-full ${STATUS_COLOR[j.status]}`}
                      aria-hidden
                    />
                    {t(STATUS_KEYS[j.status])}
                  </span>
                  {j.status === "failed" ? (
                    <span className="text-text-muted">{reasonMessage(j.code, t)}</span>
                  ) : null}
                  {j.status === "completed" && j.file !== "stored" && j.file !== "none" ? (
                    <span className="text-text-muted">{t(LOST_FILE_KEYS[j.file])}</span>
                  ) : null}
                  {j.status === "running" || !canExport(j.module) ? null : j.status ===
                      "completed" && j.file === "stored" ? (
                    <a
                      href={downloadHref(j)}
                      download={j.fileName}
                      className="text-primary underline"
                    >
                      {t("records.transfer.download")}
                    </a>
                  ) : (
                    <Button variant="ghost" size="sm" onPress={() => onRetry(j)}>
                      {t(
                        j.status === "failed"
                          ? "records.transfer.retry"
                          : "records.transfer.exportAgain",
                      )}
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
