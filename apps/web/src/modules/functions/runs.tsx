"use client";

import { formatDateTime } from "@crm/core/format";
import type { FunctionRun, FunctionRunSummary } from "@crm/core/functions/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { Named } from "@/modules/automation-rules/types";
import { loadFunctionRun } from "./actions";
import type { Result } from "./result";
import { DialogFrame, NO_ANSWER, Refusal, RunStatus } from "./shared";

/** Why a run failed: the sentence for its reason, and what the code said itself. */
function Failed({ run }: { run: FunctionRunSummary }) {
  const t = useUiTranslations();
  if (!run.reason) return null;
  return (
    <div className="text-sm text-danger">
      <p>{t(`functions.reason.${run.reason}`)}</p>
      {run.message && (
        <p className="break-words font-mono">
          {run.line ? `${t("functions.line", { line: run.line })}: ` : ""}
          {run.message}
        </p>
      )}
    </div>
  );
}

const preClass =
  "max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-hover p-3 font-mono text-sm text-text";

/** What a finished run gave back and logged. */
export function RunOutput({ run }: { run: FunctionRun }) {
  const t = useUiTranslations();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm text-text-muted">
        <RunStatus status={run.status} />
        {run.computeMs !== null && <span>{t("functions.took", { ms: run.computeMs })}</span>}
        <span>{t("functions.requests", { calls: run.calls, writes: run.writes })}</span>
      </div>
      <Failed run={run} />
      {run.status === "done" && (
        <div>
          <h4 className="mb-1 text-sm font-semibold text-text">{t("functions.result")}</h4>
          <pre className={preClass}>{JSON.stringify(run.result, null, 2)}</pre>
        </div>
      )}
      <div>
        <h4 className="mb-1 text-sm font-semibold text-text">{t("functions.log")}</h4>
        {run.log.length ? (
          <pre className={preClass}>{run.log.join("\n")}</pre>
        ) : (
          <p className="text-sm text-text-muted">{t("functions.logEmpty")}</p>
        )}
      </div>
    </div>
  );
}

function RunDetails({
  orgSlug,
  id,
  onClose,
}: {
  orgSlug: string;
  id: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [result, setResult] = useState<Result<FunctionRun> | null>(null);
  useEffect(() => {
    let open = true;
    loadFunctionRun(orgSlug, id)
      .catch(() => NO_ANSWER)
      .then((loaded) => {
        if (open) setResult(loaded);
      });
    return () => {
      open = false;
    };
  }, [orgSlug, id]);
  return (
    <DialogFrame title={t("functions.runDetails")} onClose={onClose}>
      {!result && <p role="status">{t("functions.running")}</p>}
      <Refusal result={result} />
      {result?.ok && (
        <>
          <div>
            <h4 className="mb-1 text-sm font-semibold text-text">{t("functions.startValues")}</h4>
            <pre className={preClass}>{JSON.stringify(result.value.arguments, null, 2)}</pre>
            <p className="mt-1 text-sm text-text-muted">{t("functions.secretHint")}</p>
          </div>
          <RunOutput run={result.value} />
        </>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("functions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}

/** Runs, the newest first. `show` adds the columns that the page does not say already. */
export function RunTable({
  orgSlug,
  runs,
  users,
  empty,
  show = {},
}: {
  orgSlug: string;
  runs: readonly FunctionRunSummary[];
  users: readonly Named[];
  empty: string;
  show?: { function?: true; schedule?: true };
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(null);
  const settings = `/crm/${orgSlug}/settings`;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.time")}</TableHead>
            {show.schedule && <TableHead>{t("functions.schedule.schedule")}</TableHead>}
            {show.function && <TableHead>{t("functions.function")}</TableHead>}
            <TableHead>{t("functions.source")}</TableHead>
            <TableHead>{t("functions.runFor")}</TableHead>
            <TableHead>{t("functions.version")}</TableHead>
            <TableHead>{t("functions.runStatus")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={6 + Object.keys(show).length} emptyMessage={empty}>
          {runs.map((run) => {
            const time = formatDateTime(run.createdAt, format);
            return (
              <TableRow key={run.id}>
                <TableCell>{time}</TableCell>
                {show.schedule && (
                  <TableCell>
                    {run.scheduleId && run.scheduleName ? (
                      <Link href={`${settings}/schedules/${run.scheduleId}`}>
                        {run.scheduleName}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                )}
                {show.function && (
                  <TableCell>
                    <Link href={`${settings}/functions/${run.functionId}`}>{run.functionName}</Link>
                  </TableCell>
                )}
                <TableCell>
                  {t(`functions.sources.${run.source}`)}
                  {run.record && (
                    <Link
                      className="block text-sm"
                      href={moduleRecordPath(orgSlug, run.record.module, run.record.id)}
                    >
                      {t("functions.types.record")}
                    </Link>
                  )}
                </TableCell>
                <TableCell>
                  {users.find(({ id }) => id === run.userId)?.name ?? t("functions.unknown")}
                </TableCell>
                <TableCell>{run.version ?? t("functions.unsaved")}</TableCell>
                <TableCell>
                  <RunStatus status={run.status} />
                  <Failed run={run} />
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.openRun", { time })}
                    onPress={() => setOpen(run.id)}
                  >
                    {t("functions.open")}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {open && <RunDetails orgSlug={orgSlug} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
