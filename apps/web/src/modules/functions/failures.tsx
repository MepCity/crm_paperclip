"use client";

import { formatDateTime } from "@crm/core/format";
import { FUNCTION_RUNS_LISTED } from "@crm/core/functions/limits";
import type { FunctionRunSummary } from "@crm/core/functions/model";
import { FUNCTION_PERIODS, type FunctionPeriod } from "@crm/core/functions/periods";
import { searchKey } from "@crm/core/text";
import { Fragment, type ReactNode, useState } from "react";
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
import { controlClass } from "@/modules/automation-rules/controls";
import { HeaderFilter, PageHead } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { Failed, RunDetails } from "./runs";
import { LANGUAGE, PageTabs, panelClass } from "./shared";

interface FailuresProps {
  orgSlug: string;
  runs: readonly FunctionRunSummary[];
  users: readonly Named[];
}

/** Runs of functions that failed, whatever started them. */
export function FunctionFailures({ orgSlug, runs, users }: FailuresProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<FunctionRunSummary["source"] | "">("");
  const wanted = searchKey(query.trim());
  const moduleOf = ({ record }: FunctionRunSummary) =>
    record ? display.getModulePlural(record.module) : "";
  const shown = runs.filter(
    (run) =>
      (!source || run.source === source) &&
      (!wanted ||
        [
          run.functionName,
          moduleOf(run),
          run.message ?? "",
          run.reason ? t(`functions.reason.${run.reason}`) : "",
        ].some((text) => searchKey(text).includes(wanted))),
  );
  return (
    <section aria-label={t("functions.failures")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="failures" />
      <PageHead hideTitle title={t("functions.failures")} intro={t("functions.failuresIntro")} />
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label={t("functions.failuresSearch")}
          placeholder={t("common.actions.search")}
          className={controlClass}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <HeaderFilter
          label={t("functions.source")}
          all={t("functions.failuresFilter")}
          value={source}
          options={[...new Set(runs.map((run) => run.source))].map((id) => ({
            id,
            label: t(`functions.sources.${id}`),
          }))}
          onChange={setSource}
        />
      </div>
      <FailureTable
        orgSlug={orgSlug}
        isCut={runs.length >= FUNCTION_RUNS_LISTED}
        runs={shown}
        users={users}
        empty={t(runs.length ? "functions.failuresNoMatch" : "functions.failuresEmpty")}
        heads={[
          t("functions.name"),
          t("functions.entity"),
          t("functions.module"),
          t("functions.failedAt"),
          t("functions.failedReason"),
        ]}
        cells={(run) => [
          <Fragment key="name">
            <Link href={`/crm/${orgSlug}/settings/functions/${run.functionId}`}>
              {run.functionName}
            </Link>
            <span className="block text-sm text-text-muted">
              {t(`functions.sources.${run.source}`)} • {LANGUAGE}
            </span>
          </Fragment>,
          run.record ? (
            <Link key="record" href={moduleRecordPath(orgSlug, run.record.module, run.record.id)}>
              {t("functions.types.record")}
            </Link>
          ) : (
            "-"
          ),
          moduleOf(run) || "-",
          formatDateTime(run.createdAt, format),
          <Failed key="reason" run={run} />,
        ]}
      />
    </section>
  );
}

const DAY = 86_400_000;
const DAYS: Record<FunctionPeriod, number> = { last24: 1, last7: 7, last30: 30, last90: 90 };

/** Runs of schedules that failed. */
export function ScheduleFailures({ orgSlug, runs, users }: FailuresProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const [schedule, setSchedule] = useState("");
  const [period, setPeriod] = useState<FunctionPeriod | "">("");
  const [since, setSince] = useState("");
  const names = new Map(
    runs.flatMap(({ scheduleId, scheduleName }) =>
      scheduleId && scheduleName ? [[scheduleId, scheduleName] as const] : [],
    ),
  );
  const shown = runs.filter(
    (run) => (!schedule || run.scheduleId === schedule) && run.createdAt >= since,
  );
  return (
    <section aria-label={t("functions.failures")} className={panelClass}>
      <PageHead title={t("functions.schedule.title")} intro={t("functions.schedule.intro")} />
      <PageTabs orgSlug={orgSlug} page="schedules" current="failures" />
      <div className="flex flex-wrap items-center gap-6">
        <HeaderFilter
          label={t("functions.schedule.schedule")}
          all={t("functions.schedule.allSchedules")}
          value={schedule}
          options={[...names].map(([id, label]) => ({ id, label }))}
          onChange={setSchedule}
        />
        <HeaderFilter
          label={t("functions.analysis.period")}
          all={t("functions.schedule.allDays")}
          value={period}
          options={FUNCTION_PERIODS.map((id) => ({
            id,
            label: t(`functions.analysis.periods.${id}`),
          }))}
          onChange={(next) => {
            setPeriod(next);
            setSince(next ? new Date(Date.now() - DAYS[next] * DAY).toISOString() : "");
          }}
        />
      </div>
      <FailureTable
        orgSlug={orgSlug}
        isCut={runs.length >= FUNCTION_RUNS_LISTED}
        runs={shown}
        users={users}
        empty={t(runs.length ? "functions.failuresNoMatch" : "functions.failuresEmpty")}
        heads={[
          t("functions.schedule.name"),
          t("functions.schedule.runAt"),
          t("functions.schedule.answer"),
        ]}
        cells={(run) => [
          run.scheduleId && run.scheduleName ? (
            <Link key="schedule" href={`/crm/${orgSlug}/settings/schedules/${run.scheduleId}`}>
              {run.scheduleName}
            </Link>
          ) : (
            "-"
          ),
          formatDateTime(run.createdAt, format),
          <Failed key="reason" run={run} />,
        ]}
      />
    </section>
  );
}

function FailureTable({
  orgSlug,
  isCut,
  runs,
  users,
  empty,
  heads,
  cells,
}: FailuresProps & {
  /** There can be older failures, which neither the list nor its filters reach. */
  isCut: boolean;
  empty: string;
  heads: readonly string[];
  cells: (run: FunctionRunSummary) => readonly ReactNode[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {isCut && (
        <p className="text-sm text-text-muted">
          {t("functions.failuresCut", { count: FUNCTION_RUNS_LISTED })}
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            {heads.map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={heads.length + 1} emptyMessage={empty}>
          {runs.map((run) => (
            <TableRow key={run.id}>
              {cells(run).map((cell, index) => (
                <TableCell key={heads[index]}>{cell}</TableCell>
              ))}
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("functions.openRun", {
                    time: formatDateTime(run.createdAt, format),
                  })}
                  onPress={() => setOpen(run.id)}
                >
                  {t("functions.open")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {open && (
        <RunDetails orgSlug={orgSlug} id={open} users={users} onClose={() => setOpen(null)} />
      )}
    </>
  );
}
