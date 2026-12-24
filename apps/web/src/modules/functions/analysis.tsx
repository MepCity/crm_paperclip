"use client";

import { formatDate, formatDateTime, formatNumber } from "@crm/core/format";
import { FUNCTION_KEEP_DAYS } from "@crm/core/functions/limits";
import {
  type CallCount,
  FUNCTION_PERIODS,
  type FunctionPeriod,
  type FunctionUsage,
} from "@crm/core/functions/periods";
import { useRouter } from "next/navigation";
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
import { BAD, colorAt, GOOD } from "@/modules/analytics/chart-parts";
import { Choice } from "@/modules/automation-rules/controls";
import { LANGUAGE, PageTabs, panelClass } from "./shared";

const allOf = ({ done, failed, open }: CallCount) => done + failed + open;
const PARTS = [
  ["done", GOOD],
  ["failed", BAD],
  ["open", colorAt(6)],
] as const;

/** How often functions were called, when, and how that ended. */
export function FunctionAnalysis({ orgSlug, usage }: { orgSlug: string; usage: FunctionUsage }) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const number = (value: number) => formatNumber(value, format);
  const { total, period } = usage;
  return (
    <section aria-label={t("functions.analysis.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="analysis" />
      <h2 className="sr-only">{t("functions.analysis.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">
        {t("functions.analysis.intro", { days: FUNCTION_KEEP_DAYS })}
      </p>
      <div className="max-w-xs">
        <Choice<FunctionPeriod>
          label={t("functions.analysis.period")}
          value={period}
          options={FUNCTION_PERIODS.map((id) => ({
            id,
            label: t(`functions.analysis.periods.${id}`),
          }))}
          onChange={(next) =>
            router.push(`/crm/${orgSlug}/settings/functions/analysis?period=${next}`)
          }
        />
      </div>
      <dl className="flex flex-wrap gap-8">
        {(
          [
            ["total", allOf(total)],
            ["done", total.done],
            ["failed", total.failed],
            ["credits", allOf(total)],
            // Only when there are some: otherwise the two others are the whole.
            ...(total.open ? [["open", total.open] as const] : []),
          ] as const
        ).map(([id, amount]) => (
          <div key={id}>
            <dt className="text-sm text-text-muted">{t(`functions.analysis.${id}`)}</dt>
            <dd className="text-xl font-semibold text-text">{number(amount)}</dd>
          </div>
        ))}
      </dl>
      {allOf(total) === 0 ? (
        <p className="text-md text-text-muted">{t("functions.analysis.none")}</p>
      ) : (
        <>
          <TimeChart usage={usage} />
          <div className="grid gap-6 xl:grid-cols-2">
            <CallTable
              title={t("functions.analysis.byCategory")}
              head={t("functions.category")}
              rows={usage.categories.map(({ category, ...count }) => ({
                ...{ id: category, label: t(`functions.categories.${category}`), count },
              }))}
            />
            <CallTable
              title={t("functions.analysis.bySource")}
              head={t("functions.source")}
              rows={usage.sources.map(({ source, ...count }) => ({
                ...{ id: source, label: t(`functions.sources.${source}`), count },
              }))}
            />
            <CallTable
              title={t("functions.analysis.byLanguage")}
              head={t("functions.language")}
              rows={[{ id: LANGUAGE, label: LANGUAGE, count: total }]}
            />
            <CallTable
              title={t("functions.analysis.byModule")}
              head={t("functions.module")}
              empty={t("functions.analysis.noModules")}
              rows={usage.modules.map(({ module, ...count }) => ({
                ...{ id: module, label: display.getModulePlural(module), count },
              }))}
            />
            <CallTable
              title={t("functions.analysis.mostCalled")}
              head={t("functions.name")}
              empty={t("functions.analysis.none")}
              rows={usage.functions.map(({ id, name, ...count }) => ({
                ...{ id, label: name, count },
                href: `/crm/${orgSlug}/settings/functions/${id}`,
              }))}
            />
          </div>
        </>
      )}
    </section>
  );
}

function TimeChart({ usage: { times, total, period } }: { usage: FunctionUsage }) {
  const t = useUiTranslations();
  const format = useFormat();
  const number = (value: number) => formatNumber(value, format);
  const most = Math.max(1, ...times.map(allOf));
  const label = (at: string) =>
    period === "last24" ? formatDateTime(at, format) : formatDate(at, format);
  const first = times[0];
  const last = times.at(-1);
  if (!first || !last) return null;
  const title = t("functions.analysis.overTime");
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      <ul className="flex flex-wrap gap-4 text-sm text-text-muted">
        {PARTS.filter(([id]) => total[id] > 0).map(([id, color]) => (
          <li key={id} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3 rounded-sm"
              style={{ backgroundColor: color }}
            />
            {t(`functions.analysis.${id}`)}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <div
          aria-hidden="true"
          className="flex h-40 flex-col justify-between text-right text-xs text-text-muted"
        >
          <span>{number(most)}</span>
          <span>0</span>
        </div>
        <div className="min-w-0 grow">
          <div
            role="img"
            aria-label={t("functions.analysis.chart", {
              ...{ total: number(allOf(total)), most: number(most) },
              ...{ from: label(first.from), to: label(last.to) },
            })}
            className="flex h-40 items-end gap-0.5 border-b border-border"
          >
            {times.map((bar) => (
              <div
                key={bar.from}
                title={t("functions.analysis.bar", {
                  time: label(bar.from),
                  ...{ total: number(allOf(bar)), failed: number(bar.failed) },
                })}
                className="flex h-full min-w-0 flex-1 flex-col-reverse hover:bg-surface-hover"
              >
                {PARTS.map(([id, color]) =>
                  bar[id] ? (
                    <span
                      key={id}
                      style={{ height: `${(bar[id] / most) * 100}%`, backgroundColor: color }}
                    />
                  ) : null,
                )}
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="flex justify-between pt-1 text-xs text-text-muted">
            <span>{label(first.from)}</span>
            <span>{label(last.to)}</span>
          </div>
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-primary">
          {t("functions.analysis.table")}
        </summary>
        <CallTable
          title={title}
          hideTitle
          head={t("functions.analysis.time")}
          rows={times
            .filter((bar) => allOf(bar) > 0)
            .map(({ from, done, failed, open }) => ({
              ...{ id: from, label: label(from), count: { done, failed, open } },
            }))}
        />
      </details>
    </section>
  );
}

function CallTable({
  title,
  hideTitle,
  head,
  empty,
  rows,
}: {
  title: string;
  hideTitle?: boolean;
  head: string;
  empty?: string;
  rows: readonly { id: string; label: string; count: CallCount; href?: string }[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const open = rows.some(({ count }) => count.open > 0);
  const most = Math.max(1, ...rows.map(({ count }) => allOf(count)));
  const columns = ["total", "done", "failed", ...(open ? (["open"] as const) : [])] as const;
  const table = (
    <Table scrollLabel={title}>
      <TableHeader>
        <TableRow>
          <TableHead>{head}</TableHead>
          {!hideTitle && (
            <TableHead>
              <span className="sr-only">{t("functions.analysis.share")}</span>
            </TableHead>
          )}
          {columns.map((id) => (
            <TableHead key={id}>{t(`functions.analysis.${id}`)}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody columnCount={columns.length + (hideTitle ? 1 : 2)} emptyMessage={empty}>
        {rows.map(({ id, label, count, href }) => (
          <TableRow key={id}>
            <TableCell>{href ? <Link href={href}>{label}</Link> : label}</TableCell>
            {!hideTitle && (
              <TableCell>
                {/* The numbers beside it say the same. */}
                <div aria-hidden="true" className="flex h-3 w-32">
                  {PARTS.map(([part, color]) =>
                    count[part] ? (
                      <span
                        key={part}
                        style={{ width: `${(count[part] / most) * 100}%`, backgroundColor: color }}
                      />
                    ) : null,
                  )}
                </div>
              </TableCell>
            )}
            {columns.map((column) => (
              <TableCell key={column}>
                {formatNumber(column === "total" ? allOf(count) : count[column], format)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
  if (hideTitle) return table;
  return (
    <section aria-label={title} className="min-w-0 space-y-2">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      {table}
    </section>
  );
}
