"use client";

import type { AutomationRun, RunAction } from "@crm/core/automation/model";
import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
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
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { loadBlueprintRuns, loadRuns } from "./actions";
import { Problem } from "./controls";
import type { RunsResult } from "./types";

/** What a rule did, record by record, with the reason for everything it could not do. */
export function ExecutionLog({
  orgSlug,
  ruleId,
  initial,
  reload,
}: {
  orgSlug: string;
  /** Null lists what followed the transitions of blueprints. */
  ruleId: string | null;
  initial: readonly AutomationRun[];
  /** Reads the log again when it is neither of the two above. */
  reload?: () => Promise<RunsResult>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [runs, setRuns] = useState(initial);
  const [result, setResult] = useState<RunsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const display = useMetadataDisplayAdapter();
  const why = ({ action, reason, detail }: Pick<RunAction, "action" | "reason" | "detail">) => {
    // A connected workflow notes the module its records are of, and how many.
    const [module, count] =
      action.kind === "create_record" || action.kind === "update_records"
        ? (detail ?? "").split(": ")
        : [];
    const what = /^\w+$/.test(module ?? "")
      ? [display.getModulePlural(module ?? ""), count].filter(Boolean).join(": ")
      : detail;
    return [reason && t(`automation.reason.${reason}`), what].filter(Boolean).join(": ");
  };
  return (
    <section aria-label={t("automation.log")} className="space-y-3">
      <div className="flex items-center gap-4">
        <h3 className="text-lg font-semibold text-text">{t("automation.log")}</h3>
        <Button
          variant="secondary"
          size="sm"
          isPending={loading}
          onPress={async () => {
            setLoading(true);
            const next = await (reload
              ? reload()
              : ruleId
                ? loadRuns(orgSlug, ruleId)
                : loadBlueprintRuns(orgSlug)
            ).catch((): RunsResult => ({ ok: false, code: "error" }));
            setLoading(false);
            setResult(next);
            if (next.ok) setRuns(next.value);
          }}
        >
          {t("automation.refresh")}
        </Button>
      </div>
      <Problem result={result} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("automation.logTime")}</TableHead>
            <TableHead>{t("automation.logRecord")}</TableHead>
            <TableHead>{t("automation.logTrigger")}</TableHead>
            <TableHead>{t("automation.logResult")}</TableHead>
            <TableHead>{t("automation.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("automation.logEmpty")}>
          {runs.map((run) => (
            <TableRow key={run.id}>
              <TableCell>{formatDateTime(run.finishedAt ?? run.createdAt, format)}</TableCell>
              <TableCell>
                {run.trigger === "delete" ? (
                  run.recordLabel || run.recordId
                ) : (
                  <Link href={moduleRecordPath(orgSlug, run.module, run.recordId)}>
                    {run.recordLabel || run.recordId}
                  </Link>
                )}
              </TableCell>
              <TableCell>
                {t(`automation.trigger.${run.trigger}`)}
                <span className="block text-text-muted">
                  {ruleId ? t("automation.condition", { count: run.branch + 1 }) : run.ruleName}
                </span>
              </TableCell>
              <TableCell>
                {t(`automation.runStatus.${run.status}`)}
                {run.status === "scheduled" && run.dueAt && (
                  <span className="block text-text-muted">
                    {t("automation.dueAt", { time: formatDateTime(run.dueAt, format) })}
                  </span>
                )}
                {run.reason && (
                  <span className="block text-text-muted">
                    {t(`automation.reason.${run.reason}`)}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <ul>
                  {run.actions.map((step, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a finished list never changes
                    <li key={index}>
                      {t(`automation.kind.${step.action.kind}`)}
                      {step.saved && ` “${step.saved.name}”`}:{" "}
                      {t(
                        `automation.runStatus.${
                          step.state === "pending" && run.status === "scheduled"
                            ? "scheduled"
                            : step.state
                        }`,
                      )}
                      {why(step) && <span className="text-text-muted"> ({why(step)})</span>}
                      {step.action.kind === "function" && step.functionRunId && (
                        <>
                          {" "}
                          <Link
                            href={`/crm/${orgSlug}/settings/functions/${step.action.functionId}`}
                          >
                            {t("functions.history")}
                          </Link>
                        </>
                      )}
                      {step.circuitRunId && (
                        <>
                          {" "}
                          <Link
                            className="underline"
                            href={`/crm/${orgSlug}/settings/circuits/runs/${step.circuitRunId}`}
                          >
                            {t("circuits.log")}
                          </Link>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
