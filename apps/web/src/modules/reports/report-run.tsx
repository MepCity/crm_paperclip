"use client";

import type { ReportInput, ReportSort } from "@crm/core/definitions";
import { formatNumber } from "@crm/core/format";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "./port";
import type { ReportBuilderActions } from "./report-actions";
import { reportRowCount } from "./report-count";
import { FAILED, type ReportDraftState } from "./report-draft";
import { ReportTable } from "./report-table";

const PREVIEW_DELAY = 400;
const ERRORS: Record<string, MessageKey> = {
  conflict: "modules.definitionWrites.stale",
  forbidden: "modules.definitionWrites.forbidden",
  validation: "modules.definitionWrites.validation",
};
export const builderError = (code: string): MessageKey =>
  ERRORS[code] ?? "modules.definitionWrites.error";

/**
 * Runs the report again whenever it changes. Only the answer to the newest question is shown,
 * whichever arrives last.
 */
function useReportRun(state: ReportDraftState, actions: ReportBuilderActions, preview: boolean) {
  const t = useUiTranslations();
  const { complete } = state;
  const question = JSON.stringify({
    ...state.input,
    name: t("reports.builder.untitled"),
    description: "",
    folder: "",
  });
  const run = useRef(actions.run);
  run.current = actions.run;
  const newest = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: an attempt repeats the same question.
  useEffect(() => {
    const own = ++newest.current;
    if (!complete) {
      setBusy(false);
      return;
    }
    setBusy(true);
    const answer = (work: () => void) => {
      if (own !== newest.current) return;
      setBusy(false);
      work();
    };
    const failed = (code: string) =>
      answer(() => {
        setResult(null);
        setError(code);
      });
    const timer = setTimeout(
      () =>
        run.current(JSON.parse(question) as ReportInput, preview).then(
          (outcome) =>
            outcome.ok
              ? answer(() => {
                  setError(null);
                  setResult(outcome.value);
                })
              : failed(outcome.error.code),
          () => failed(FAILED),
        ),
      preview ? PREVIEW_DELAY : 0,
    );
    return () => {
      clearTimeout(timer);
      newest.current++;
    };
  }, [question, complete, preview, attempt]);
  return { busy, result, error, again: () => setAttempt((count) => count + 1) };
}

const PARTS = ["details", "subtotals", "grandTotal", "wrap"] as const;

/** The report beside its settings, or in full after "Run". */
export function ReportRun({
  state,
  actions,
  preview,
}: {
  state: ReportDraftState;
  actions: ReportBuilderActions;
  preview: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const { busy, result, error, again } = useReportRun(state, actions, preview);
  const [parts, setParts] = useState({
    details: true,
    subtotals: true,
    grandTotal: true,
    wrap: true,
  });
  const showParts = t("reports.builder.view.title");
  return (
    <section
      aria-label={t(preview ? "reports.builder.preview" : "modules.definitionWrites.results")}
      aria-busy={busy}
      className="min-w-0 space-y-3"
    >
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1">
        {!preview && result && (
          <p className="font-semibold">
            {t("modules.definitionWrites.total", {
              count: formatNumber(reportRowCount(result), format),
            })}
          </p>
        )}
        {preview && (
          <p className="min-w-0 text-text-muted">{t("reports.builder.previewLimited")}</p>
        )}
        <p role="status" className="text-text-muted">
          {busy ? t("modules.reports.loadingDetail") : ""}
        </p>
        <div className="ml-auto">
          <PopoverTrigger>
            <Button
              variant="ghost"
              className={preview ? "text-(--color-task-record-blue)! underline" : "gap-1"}
            >
              {showParts}
              {!preview && <Icons.chevronDown className="size-4" aria-hidden />}
            </Button>
            <Popover title={showParts} hideTitle placement="bottom end">
              <div className="space-y-3">
                {PARTS.map((part) => (
                  <Checkbox
                    key={part}
                    label={t(`reports.builder.view.${part}`)}
                    isSelected={parts[part]}
                    onChange={(shown) => setParts({ ...parts, [part]: shown })}
                  />
                ))}
              </div>
            </Popover>
          </PopoverTrigger>
        </div>
      </div>
      {state.status === "ready" && !state.complete && (
        <p className="py-12 text-center text-text-muted">{t("reports.builder.incomplete")}</p>
      )}
      {error && !busy && state.complete && (
        <div className="space-y-3">
          <p role="alert">{t(builderError(error))}</p>
          <Button variant="secondary" onPress={again}>
            {t("modules.assignment.retry")}
          </Button>
        </div>
      )}
      {result && state.complete && !error && (
        <ReportTable
          result={result}
          preview={preview}
          {...parts}
          sort={state.draft.sort}
          onSort={(sort: ReportSort) => state.update({ sort })}
        />
      )}
    </section>
  );
}
