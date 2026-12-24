"use client";

import type { AutomationRun } from "@crm/core/automation/model";
import type {
  BlueprintModuleUsage,
  BlueprintRecordUsage,
  BlueprintUsage,
  Duration,
  NamedRecords,
} from "@crm/core/blueprints";
import { formatDateTime, formatNumber } from "@crm/core/format";
import { USAGE_PERIODS, type UsagePeriod } from "@crm/core/usage-period";
import { type ReactNode, useEffect, useRef, useState } from "react";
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
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import { ExecutionLog } from "@/modules/automation-rules/execution-log";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { loadBlueprintModules, loadBlueprintRecordUsage, loadBlueprintUsage } from "./actions";
import { Problem } from "./controls";
import { durationText } from "./duration-text";
import { useStateName } from "./state-name";
import type { BlueprintResult } from "./types";

const REPORTS = [
  "overall",
  "blueprintTime",
  "stateTime",
  "active",
  "completed",
  "transitions",
  "records",
  "durations",
] as const;
type Report = (typeof REPORTS)[number];
/** These say how it is now, so they have no period. */
const NOW: readonly Report[] = ["active", "records"];
const BY_RECORD: readonly Report[] = ["active", "completed", "durations"];
/** These compare all blueprints; the others are about one. */
const OF_ALL: readonly Report[] = ["blueprintTime", "records"];

function Grid({
  label,
  heads,
  rows,
  empty,
}: {
  label: string;
  heads: readonly string[];
  rows: readonly { id: string; cells: readonly ReactNode[] }[];
  empty: string;
}) {
  return (
    <section aria-label={label} className="space-y-2">
      <h4 className="text-md font-semibold text-text">{label}</h4>
      <Table>
        <TableHeader>
          <TableRow>
            {heads.map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody columnCount={heads.length} emptyMessage={empty}>
          {rows.map(({ id, cells }) => (
            <TableRow key={id}>
              {cells.map((cell, index) => (
                <TableCell key={heads[index]}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/** How records move through the blueprints, taken from their timelines. */
export function UsageReports({
  orgSlug,
  usage: everything,
  runs,
}: {
  orgSlug: string;
  /** Over all time; other periods are asked for. */
  usage: readonly BlueprintUsage[];
  runs: readonly AutomationRun[];
}) {
  const t = useUiTranslations();
  const stateName = useStateName();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [report, setReport] = useState<Report>("overall");
  const [period, setPeriod] = useState<UsagePeriod>("all");
  const [chosen, setChosen] = useState(
    (everything.find(({ entered }) => entered) ?? everything[0])?.id ?? "",
  );
  const [ofPeriod, setOfPeriod] = useState<readonly BlueprintUsage[] | null>(null);
  const [modules, setModules] = useState<readonly BlueprintModuleUsage[] | null>(null);
  const [records, setRecords] = useState<BlueprintRecordUsage | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<BlueprintResult<unknown> | null>(null);
  const latest = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure, and fresh figures of the page mean that something changed.
  useEffect(() => {
    const request = ++latest.current;
    async function load<T>(work: () => Promise<BlueprintResult<T>>, show: (value: T) => void) {
      setBusy(true);
      const answer = await work().catch(
        (): BlueprintResult<T> => ({ ok: false, message: t("common.error") }),
      );
      // A slow answer for an earlier choice is dropped.
      if (request !== latest.current) return;
      setBusy(false);
      if (answer.ok) show(answer.value);
      else setProblem(answer);
    }
    setProblem(null);
    setBusy(false);
    setOfPeriod(null);
    setModules(null);
    setRecords(null);
    if (report === "records") void load(() => loadBlueprintModules(orgSlug), setModules);
    else if (BY_RECORD.includes(report)) {
      if (chosen)
        void load(
          () => loadBlueprintRecordUsage(orgSlug, chosen, report === "active" ? "all" : period),
          setRecords,
        );
    } else if (period !== "all") void load(() => loadBlueprintUsage(orgSlug, period), setOfPeriod);
  }, [orgSlug, report, period, chosen, everything]);

  const usage = period === "all" ? everything : ofPeriod;
  const known = everything.find(({ id }) => id === chosen);
  const one = usage?.find(({ id }) => id === chosen);
  const number = (value: number) => formatNumber(value, format);
  const seconds = (value: number | null) =>
    value === null ? "—" : durationText(value, format.language ?? format.locale);
  const time = (value: Duration | null, part: "average" | "shortest" | "longest" = "average") =>
    seconds(value?.[part] ?? null);
  const nameOf = ({ name, deleted }: BlueprintUsage) =>
    deleted ? t("blueprints.usage.deletedName", { name }) : name;
  const word = (
    key:
      | "entered"
      | "active"
      | "completed"
      | "left"
      | "gone"
      | "averageTime"
      | "shortest"
      | "longest"
      | "passed"
      | "times"
      | "differentRecords"
      | "enteredAt"
      | "since"
      | "steps"
      | "completedAt"
      | "timesCompleted"
      | "duration"
      | "timesIn"
      | "stillIn"
      | "total"
      | "none",
  ) => t(`blueprints.usage.${key}`);
  const nothing = t("blueprints.usage.nothing");

  const stateLabel = ({ state, stateLabel: label }: { state: string; stateLabel: string }) =>
    stateName(known ?? { module: "", field: "" }, { value: state, label });
  const tab = known ? (resolveModuleScreenByApiName(known.module)?.tab ?? known.module) : "";
  const recordLink = ({ recordId, name }: { recordId: string; name: string }) => (
    <Link href={`/crm/${orgSlug}/tab/${encodeURIComponent(tab)}/${encodeURIComponent(recordId)}`}>
      {name}
    </Link>
  );
  function recordGrid<Row extends { recordId: string }>(
    list: NamedRecords<Row>,
    columns: readonly { head: string; cell: (row: Row) => ReactNode }[],
  ) {
    return (
      <>
        <Grid
          label={known ? nameOf(known) : ""}
          heads={[t("blueprints.record"), ...columns.map(({ head }) => head)]}
          empty={t("blueprints.noRecords")}
          rows={list.rows.map((row, index) => ({
            id: `${row.recordId}.${index}`,
            cells: [recordLink(row), ...columns.map(({ cell }) => cell(row))],
          }))}
        />
        {(
          [
            ["more", { shown: list.rows.length, count: list.more }],
            ["hidden", { count: list.hidden }],
            ["goneRecords", { count: list.deleted }],
          ] as const
        ).map(([key, values]) =>
          values.count > 0 ? (
            <p key={key} className="text-sm text-text-muted">
              {t(`blueprints.usage.${key}`, values)}
            </p>
          ) : null,
        )}
      </>
    );
  }

  const overall = () => (
    <>
      <Grid
        label={t("blueprints.usage.overall")}
        empty={t("blueprints.empty")}
        heads={[
          ...[t("blueprints.blueprint"), t("blueprints.module"), word("entered")],
          ...[word("active"), word("completed"), word("left"), word("gone")],
          word("averageTime"),
        ]}
        rows={(usage ?? []).map((item) => ({
          id: item.id,
          cells: [
            ...[nameOf(item), display.getModulePlural(item.module)],
            ...[item.entered, item.active, item.completed, item.left, item.gone].map(number),
            time(item.time),
          ],
        }))}
      />
      {one && (
        <>
          <Grid
            label={t("blueprints.usage.states")}
            empty={nothing}
            heads={[
              ...[t("blueprints.state"), word("active"), word("passed")],
              ...[word("averageTime"), word("shortest"), word("longest")],
            ]}
            rows={one.states.map((state) => ({
              id: state.value,
              cells: [
                ...[stateName(one, state), number(state.active), number(state.time?.count ?? 0)],
                ...[time(state.time), time(state.time, "shortest"), time(state.time, "longest")],
              ],
            }))}
          />
          {transitions()}
        </>
      )}
    </>
  );
  const transitions = () =>
    one && (
      <Grid
        label={t("blueprints.usage.transitions")}
        empty={nothing}
        heads={[t("blueprints.transitionName"), word("times"), word("differentRecords")]}
        rows={one.transitions.map(({ id, name, count, records: different }) => ({
          id,
          cells: [name, number(count), number(different)],
        }))}
      />
    );
  const content = (): ReactNode => {
    switch (report) {
      case "overall":
        return overall();
      case "transitions":
        return transitions();
      case "blueprintTime":
        return (
          <Grid
            label={t("blueprints.usage.kinds.blueprintTime")}
            empty={t("blueprints.empty")}
            heads={[
              ...[t("blueprints.blueprint"), t("blueprints.module"), word("completed")],
              ...[word("averageTime"), word("shortest"), word("longest")],
            ]}
            rows={(usage ?? []).map((item) => ({
              id: item.id,
              cells: [
                ...[nameOf(item), display.getModulePlural(item.module), number(item.completed)],
                ...[time(item.time), time(item.time, "shortest"), time(item.time, "longest")],
              ],
            }))}
          />
        );
      case "stateTime":
        return (
          one && (
            <Grid
              label={nameOf(one)}
              empty={nothing}
              heads={[
                ...[t("blueprints.state"), word("passed")],
                ...[word("averageTime"), word("shortest"), word("longest")],
              ]}
              rows={one.states.map((state) => ({
                id: state.value,
                cells: [
                  ...[stateName(one, state), number(state.time?.count ?? 0)],
                  ...[time(state.time), time(state.time, "shortest"), time(state.time, "longest")],
                ],
              }))}
            />
          )
        );
      case "active":
        return (
          records &&
          recordGrid(records.active, [
            { head: t("blueprints.state"), cell: stateLabel },
            { head: word("since"), cell: ({ since }) => formatDateTime(since, format) },
            { head: word("enteredAt"), cell: ({ enteredAt }) => formatDateTime(enteredAt, format) },
            { head: word("steps"), cell: ({ steps }) => number(steps) },
          ])
        );
      case "completed":
        return (
          records &&
          recordGrid(records.completed, [
            {
              head: word("completedAt"),
              cell: ({ completedAt }) => formatDateTime(completedAt, format),
            },
            { head: word("duration"), cell: (row) => seconds(row.seconds) },
            { head: word("timesCompleted"), cell: ({ times }) => number(times) },
          ])
        );
      case "durations":
        return (
          records &&
          recordGrid(records.states, [
            { head: t("blueprints.state"), cell: stateLabel },
            { head: word("duration"), cell: (row) => seconds(row.seconds) },
            { head: word("timesIn"), cell: ({ times }) => number(times) },
            { head: word("stillIn"), cell: ({ now }) => (now ? t("blueprints.usage.yes") : "—") },
          ])
        );
      case "records":
        return modules?.map(({ module, blueprints, none, total }) => (
          <Grid
            key={module}
            label={display.getModulePlural(module)}
            empty={nothing}
            heads={[t("blueprints.blueprint"), t("blueprints.usage.count")]}
            rows={[
              ...blueprints.map(({ id, name, records: count }) => ({
                id,
                cells: [name, number(count)],
              })),
              { id: "none", cells: [word("none"), number(none)] },
              {
                id: "total",
                cells: [
                  <strong key="name">{word("total")}</strong>,
                  <strong key="count">{number(total)}</strong>,
                ],
              },
            ]}
          />
        ));
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-md text-text-muted">{t("blueprints.usage.intro")}</p>
      <div className="flex flex-col gap-6 lg:flex-row">
        <nav aria-label={t("blueprints.usage.reports")} className="shrink-0 lg:w-64">
          <ul className="space-y-1">
            {REPORTS.map((id) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={id === report ? "true" : undefined}
                  onClick={() => setReport(id)}
                  className={`w-full cursor-pointer rounded-md px-3 py-2 text-left text-md ${
                    id === report
                      ? "bg-surface-hover font-semibold text-text"
                      : "text-text-muted hover:bg-surface-hover hover:text-text"
                  }`}
                >
                  {t(`blueprints.usage.kinds.${id}`)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section
          aria-label={t(`blueprints.usage.kinds.${report}`)}
          aria-busy={busy}
          className="min-w-0 grow space-y-4"
        >
          <h3 className="text-lg font-semibold text-text">
            {t(`blueprints.usage.kinds.${report}`)}
          </h3>
          <p className="max-w-3xl text-sm text-text-muted">
            {t(`blueprints.usage.hints.${report}`)}{" "}
            {NOW.includes(report) && t("blueprints.usage.nowIntro")}
          </p>
          <div className="flex flex-wrap gap-4">
            {!OF_ALL.includes(report) && everything.length > 0 && (
              <Choice
                label={t("blueprints.blueprint")}
                value={chosen}
                options={everything.map((item) => ({ id: item.id, label: nameOf(item) }))}
                onChange={setChosen}
              />
            )}
            {!NOW.includes(report) && (
              <Choice<UsagePeriod>
                label={t("blueprints.usage.period")}
                value={period}
                options={USAGE_PERIODS.map((id) => ({
                  id,
                  label: t(`blueprints.usage.periods.${id}`),
                }))}
                onChange={setPeriod}
              />
            )}
          </div>
          <Problem result={problem} />
          {busy ? (
            <p role="status" className="text-md text-text-muted">
              {t("blueprints.usage.loading")}
            </p>
          ) : (
            content()
          )}
        </section>
      </div>
      {report === "overall" && <ExecutionLog orgSlug={orgSlug} ruleId={null} initial={runs} />}
    </div>
  );
}
