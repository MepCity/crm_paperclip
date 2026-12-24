"use client";

import type { Backup, BackupOverview } from "@crm/core/data-admin";
import { formatDateTime, formatNumber } from "@crm/core/format";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import {
  type BackupResult,
  loadBackups,
  scheduleBackup,
  startBackup,
  stopBackupSchedule,
} from "./backup-actions";
import { BackupForm, useScheduleText } from "./backup-form";
import { useByteSize } from "./byte-size";

const POLL_MS = 3_000;
const EVENTS = {
  scheduled: "dataAdmin.backup.eventScheduled",
  stopped: "dataAdmin.backup.eventStopped",
  requested: "dataAdmin.backup.eventRequested",
  ready: "dataAdmin.backup.eventReady",
  failed: "dataAdmin.backup.eventFailed",
  skipped: "dataAdmin.backup.eventSkipped",
  downloaded: "dataAdmin.backup.eventDownloaded",
  expired: "dataAdmin.backup.eventExpired",
} as const;

const card = "rounded-lg border border-border bg-surface p-6 shadow-xs";

function Downloads({ backup, orgSlug }: { backup: Backup; orgSlug: string }) {
  const t = useUiTranslations();
  const bytes = useByteSize();
  const seen = { data: 0, files: 0 };
  return (
    <ul className="flex flex-col gap-1">
      {backup.parts.map((part, index) => {
        const number = ++seen[part.kind];
        return (
          <li key={part.file}>
            <a
              download
              className="text-primary hover:underline"
              href={`/crm/v9/settings/data-backup/${backup.id}/${index + 1}?org=${encodeURIComponent(orgSlug)}`}
            >
              {t(
                part.kind === "data" ? "dataAdmin.backup.dataPart" : "dataAdmin.backup.filesPart",
                {
                  number,
                },
              )}
            </a>{" "}
            <span className="text-text-muted">({bytes(part.bytes)})</span>
          </li>
        );
      })}
    </ul>
  );
}

export function BackupScreen({
  orgSlug,
  initial,
  users,
}: {
  orgSlug: string;
  initial: BackupOverview;
  users: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const describe = useScheduleText();
  const [overview, setOverview] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { schedule, backups, log } = overview;
  const busy = backups.some(({ status }) => status === "queued" || status === "running");

  const take = useCallback((result: BackupResult): boolean => {
    if (result.status === "error") {
      setError(Object.values(result.fieldErrors ?? {}).flat()[0] ?? result.message);
      return false;
    }
    setError(null);
    setOverview(result.overview);
    return true;
  }, []);

  useEffect(() => {
    if (!busy) return;
    let gone = false;
    const timer = setInterval(async () => {
      const result = await loadBackups(orgSlug).catch(() => null);
      if (gone) return;
      if (result) take(result);
      else setError(t("dataAdmin.backup.loadError"));
    }, POLL_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [busy, orgSlug, take, t]);

  async function change(work: () => Promise<BackupResult>) {
    setPending(true);
    try {
      if (take(await work())) setEditing(false);
    } catch {
      setError(t("common.error"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className={card}>
        <h2 className="mb-2 text-xl font-semibold text-text">{t("dataAdmin.backup.title")}</h2>
        <p className="mb-1 max-w-4xl text-sm text-text">{t("dataAdmin.backup.intro")}</p>
        <p className="mb-1 max-w-4xl text-sm text-text-muted">{t("dataAdmin.backup.contents")}</p>
        <p className="mb-6 max-w-4xl text-sm text-text-muted">{t("dataAdmin.backup.purpose")}</p>
        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}
        {editing ? (
          <BackupForm
            current={schedule}
            pending={pending}
            canStartNow={!busy}
            onSchedule={(input) => void change(() => scheduleBackup(orgSlug, input))}
            onStart={() => void change(() => startBackup(orgSlug))}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {schedule && (
              <div className="text-sm text-text">
                <h3 className="mb-1 text-lg font-semibold">{t("dataAdmin.backup.scheduled")}</h3>
                <p>{describe(schedule)}</p>
                <p>
                  {t("dataAdmin.backup.next", {
                    time: formatDateTime(schedule.nextRunAt, format),
                  })}
                </p>
              </div>
            )}
            <div className="flex gap-3">
              <Button onPress={() => setEditing(true)}>{t("dataAdmin.backup.preference")}</Button>
              {schedule && (
                <Button variant="secondary" onPress={() => setStopping(true)}>
                  {t("dataAdmin.backup.stop")}
                </Button>
              )}
            </div>
          </div>
        )}
      </section>

      {backups.length > 0 && (
        <section className={card}>
          <h2 className="mb-4 text-xl font-semibold text-text">{t("dataAdmin.backup.backups")}</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dataAdmin.backup.requested")}</TableHead>
                <TableHead>{t("dataAdmin.backup.status")}</TableHead>
                <TableHead>{t("dataAdmin.backup.content")}</TableHead>
                <TableHead>{t("dataAdmin.backup.files")}</TableHead>
                <TableHead>{t("dataAdmin.backup.expires")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={5} emptyMessage={t("dataAdmin.backup.emptyBackups")}>
              {backups.map((backup) => (
                <TableRow key={backup.id}>
                  <TableCell>{formatDateTime(backup.requestedAt, format)}</TableCell>
                  <TableCell>{t(`dataAdmin.backup.${backup.status}`)}</TableCell>
                  <TableCell>
                    {backup.recordCount === null
                      ? "—"
                      : t("dataAdmin.backup.counts", {
                          records: formatNumber(backup.recordCount, format),
                          files: formatNumber(backup.fileCount ?? 0, format),
                        })}
                    {backup.missingFiles > 0 && (
                      <span className="block text-text-muted">
                        {t("dataAdmin.backup.missing", { count: backup.missingFiles })}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {backup.status === "ready" ? (
                      <Downloads backup={backup} orgSlug={orgSlug} />
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    {backup.expiresAt ? formatDateTime(backup.expiresAt, format) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      {log.length > 0 && (
        <section className={card}>
          <h2 className="mb-4 text-xl font-semibold text-text">{t("dataAdmin.backup.log")}</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dataAdmin.backup.time")}</TableHead>
                <TableHead>{t("dataAdmin.backup.event")}</TableHead>
                <TableHead>{t("dataAdmin.backup.by")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={3} emptyMessage={t("dataAdmin.backup.emptyLog")}>
              {log.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>{formatDateTime(entry.at, format)}</TableCell>
                  <TableCell>{t(EVENTS[entry.event], { file: entry.detail ?? "" })}</TableCell>
                  <TableCell>
                    {entry.actorId
                      ? (users[entry.actorId] ?? t("dataAdmin.backup.formerUser"))
                      : t("dataAdmin.backup.system")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <ConfirmDialog
        isOpen={stopping}
        onOpenChange={setStopping}
        tone="danger"
        title={t("dataAdmin.backup.stopTitle")}
        message={t("dataAdmin.backup.stopText")}
        confirmLabel={t("dataAdmin.backup.stopConfirm")}
        cancelLabel={t("dataAdmin.backup.cancel")}
        onConfirm={() => change(() => stopBackupSchedule(orgSlug))}
      />
    </div>
  );
}
