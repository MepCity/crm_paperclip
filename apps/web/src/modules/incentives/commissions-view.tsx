"use client";

import type {
  CommissionFilter,
  CommissionLine,
  IncentiveHome,
  Named,
  Summary,
  Sums,
} from "@crm/core/incentives";
import { serializeCsv } from "@crm/core/transfer/csv";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiLanguage } from "@/i18n/client-provider";
import { saveBlob } from "@/lib/save-blob";
import { Choice } from "@/modules/automation-rules/controls";
import { NO_ANSWER } from "@/modules/functions/shared";
import { exportCommissions } from "./actions";
import { CommissionTable } from "./commission-table";
import { Heading, Refusal, useIncentiveText } from "./shared";
import { addressOf, COMMISSION_STATES, type IncentiveTab } from "./tabs";

const PAGE = 50;
const SUMS = ["earned", "pending", "approved", "open", "paid"] as const;

function SumTable({
  title,
  head,
  rows,
  currency,
}: {
  title: string;
  head: string;
  rows: readonly (Sums & { id: string; name: string })[];
  currency: string;
}) {
  const { t, money } = useIncentiveText(currency);
  return (
    <section aria-label={title} className="space-y-2">
      <Heading title={title} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{head}</TableHead>
            {SUMS.map((sum) => (
              <TableHead key={sum}>{t(`incentives.sums.${sum}`)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{row.name}</TableCell>
              {SUMS.map((sum) => (
                <TableCell key={sum}>{money(row[sum])}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/** What was earned in each month of the sales, with a bar to compare them by. */
function Trend({ trend, currency }: { trend: Summary["trend"]; currency: string }) {
  const { t, money } = useIncentiveText(currency);
  const language = useUiLanguage();
  const most = Math.max(...trend.map(({ earned }) => Math.abs(earned)), 0);
  const month = new Intl.DateTimeFormat(language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <section aria-label={t("incentives.trend")} className="space-y-2">
      <Heading title={t("incentives.trend")} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("incentives.columns.month")}</TableHead>
            <TableHead>{t("incentives.sums.earned")}</TableHead>
            <TableHead>{t("incentives.sums.paid")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {trend.map((one) => (
            <TableRow key={one.month}>
              <TableCell>{month.format(new Date(`${one.month}-01T00:00:00Z`))}</TableCell>
              <TableCell>
                <span className="flex items-center gap-3">
                  <span className="w-32 shrink-0">{money(one.earned)}</span>
                  <span aria-hidden className="h-3 flex-1">
                    <span
                      className={`block h-3 rounded ${one.earned < 0 ? "bg-danger" : "bg-primary"}`}
                      style={{ width: `${most ? (Math.abs(one.earned) / most) * 100 : 0}%` }}
                    />
                  </span>
                </span>
              </TableCell>
              <TableCell>{money(one.paid)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function Filters({
  orgSlug,
  tab,
  filter,
  plans,
  people,
}: {
  orgSlug: string;
  tab: IncentiveTab;
  filter: CommissionFilter;
  plans: readonly Named[];
  people: readonly Named[];
}) {
  const { t, person } = useIncentiveText("");
  const router = useRouter();
  const change = (changes: Partial<CommissionFilter>) =>
    router.push(addressOf(orgSlug, tab, { ...filter, page: 1, ...changes }));
  const all = { id: "", label: t("incentives.filter.all") };
  const some = filter.person || filter.planId || filter.state || filter.from || filter.to;
  return (
    <search aria-label={t("incentives.filter.label")} className="flex flex-wrap items-end gap-3">
      {tab !== "mine" && (
        <Choice
          label={t("incentives.filter.person")}
          value={filter.person ?? ""}
          options={[all, ...people.map(({ id, name }) => ({ id, label: person(name) }))]}
          onChange={(id) => change({ person: id || undefined })}
        />
      )}
      <Choice
        label={t("incentives.filter.plan")}
        value={filter.planId ?? ""}
        options={[all, ...plans.map(({ id, name }) => ({ id, label: name }))]}
        onChange={(id) => change({ planId: id || undefined })}
      />
      <Choice
        label={t("incentives.filter.state")}
        value={filter.state ?? ""}
        options={[
          all,
          ...COMMISSION_STATES.map((id) => ({ id, label: t(`incentives.states.${id}`) })),
        ]}
        onChange={(id) => change({ state: COMMISSION_STATES.find((state) => state === id) })}
      />
      {(["from", "to"] as const).map((end) => (
        <DatePicker
          key={end}
          label={t(`incentives.filter.${end}`)}
          value={filter[end] ?? null}
          onChange={(value) => {
            // A year that is still being typed is a day of long ago.
            if (value === null || value >= "1900") change({ [end]: value ?? undefined });
          }}
        />
      ))}
      {some && <Link href={addressOf(orgSlug, tab, {})}>{t("incentives.filter.clear")}</Link>}
    </search>
  );
}

/** Incentives of the viewer or of the people below them: sums, months and the list. */
export function CommissionsView({
  orgSlug,
  tab,
  home,
  filter,
  filters,
  summary,
  rows,
  count,
}: {
  orgSlug: string;
  tab: "mine" | "team" | "partners";
  home: IncentiveHome;
  filter: CommissionFilter;
  filters: Record<"plans" | "people", Named[]>;
  summary: Summary;
  rows: readonly CommissionLine[];
  count: number;
}) {
  const { t, money, day, person, source } = useIncentiveText(home.currency);
  const [failure, setFailure] = useState<Awaited<ReturnType<typeof exportCommissions>> | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const page = filter.page ?? 1;
  const save = async () => {
    setPending(true);
    const result = await exportCommissions(orgSlug, filter).catch(() => NO_ANSWER);
    setPending(false);
    setFailure(result);
    if (!result.ok) return;
    const columns = [
      "day",
      "person",
      "plan",
      "code",
      "source",
      "base",
      "earned",
      "pending",
      "approved",
      "paid",
      "state",
    ] as const;
    const csv = serializeCsv(
      columns.map((column) => t(`incentives.columns.${column}`)),
      result.value.map((line) => [
        day(line.eventDay),
        person(line.recipient.name),
        line.plan.name,
        line.plan.code,
        source(line),
        line.base === null ? t("incentives.hidden") : money(line.base),
        money(line.earned),
        money(line.pending),
        money(line.approved),
        money(line.paid),
        t(`incentives.states.${line.state}`),
      ]),
    );
    saveBlob(
      new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
      `${t("incentives.exportName")}.csv`,
    );
  };
  return (
    <>
      <Filters orgSlug={orgSlug} tab={tab} filter={filter} {...filters} />
      <dl className="grid gap-3 sm:grid-cols-5">
        {SUMS.map((sum) => (
          <div key={sum} className="rounded-md border border-border p-3">
            <dt className="text-sm text-text-muted">{t(`incentives.sums.${sum}`)}</dt>
            <dd className="text-lg font-semibold text-text">{money(summary[sum])}</dd>
          </div>
        ))}
      </dl>
      {tab !== "mine" && summary.byPerson.length > 0 && (
        <SumTable
          title={t("incentives.byPerson")}
          head={t("incentives.columns.person")}
          rows={summary.byPerson.map((row) => ({ ...row, name: person(row.name) }))}
          currency={home.currency}
        />
      )}
      {summary.byPlan.length > 0 && (
        <SumTable
          title={t("incentives.byPlan")}
          head={t("incentives.columns.plan")}
          rows={summary.byPlan}
          currency={home.currency}
        />
      )}
      {summary.trend.length > 0 && <Trend trend={summary.trend} currency={home.currency} />}
      <section aria-label={t("incentives.list")} className="space-y-2">
        <Heading title={t("incentives.list")}>
          {count > 0 && (
            <Button variant="secondary" isPending={pending} onPress={() => void save()}>
              {t("incentives.export")}
            </Button>
          )}
        </Heading>
        <Refusal result={failure} />
        <CommissionTable
          orgSlug={orgSlug}
          home={home}
          rows={rows}
          empty={t(`incentives.empty.${tab}`)}
          showPerson={tab !== "mine"}
        />
        {count > PAGE && (
          <p className="flex items-center gap-4 text-sm text-text-muted">
            {t("incentives.pages", {
              from: (page - 1) * PAGE + 1,
              to: Math.min(page * PAGE, count),
              count,
            })}
            {page > 1 && (
              <Link href={addressOf(orgSlug, tab, { ...filter, page: page - 1 })}>
                {t("incentives.previous")}
              </Link>
            )}
            {page * PAGE < count && (
              <Link href={addressOf(orgSlug, tab, { ...filter, page: page + 1 })}>
                {t("incentives.next")}
              </Link>
            )}
          </p>
        )}
      </section>
    </>
  );
}
