"use client";

import type { ForecastState } from "@crm/core/forecasts/model";
import { type ForecastNode, forecastNodes } from "@crm/core/forecasts/tree";
import { formatDate } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { type Icon, Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { moduleTabPath } from "@/lib/crm-paths";
import { ConfigurationDialog, type ConfigurationProps } from "./configuration-dialog";
import { DeleteForecast } from "./delete-forecast";
import { useForecastLabels } from "./labels";
import type { ForecastActions, ForecastLine } from "./port";

export interface ForecastFilter {
  measure: string;
  year: string;
  node: string;
  archived: boolean;
}
export const STATE_BADGE = {
  upcoming: "neutral",
  active: "success",
  completed: "neutral",
  archived: "warning",
} as const satisfies Record<ForecastState, string>;

export function ForecastsScreen({
  lines,
  years,
  hasArchived,
  hierarchy,
  filter,
  administrator,
  manages,
  actions,
  ...configuration
}: Omit<ConfigurationProps, "actions"> & {
  lines: readonly ForecastLine[];
  years: readonly number[];
  hasArchived: boolean;
  /** Roles and people the viewer may look at. */
  hierarchy: ForecastNode;
  filter: ForecastFilter;
  /** May change the configuration. */
  administrator: boolean;
  /** May make, change and delete forecasts. */
  manages: boolean;
  actions: ForecastActions;
}) {
  const labels = useForecastLabels();
  const { t } = labels;
  const router = useRouter();
  const [configuring, setConfiguring] = useState(false);
  const { orgSlug, settings } = configuration;
  const path = moduleTabPath(orgSlug, "Forecasts");
  const dialog = configuring && (
    <ConfigurationDialog
      {...configuration}
      actions={actions}
      onClose={() => setConfiguring(false)}
    />
  );
  if (!settings)
    return (
      <section className="flex min-h-full flex-col items-center gap-8 bg-surface p-10 text-center">
        <div>
          <h2 className="text-2xl font-semibold">{t("forecasts.title")}</h2>
          <p className="mt-2 text-text-muted">{t("forecasts.intro")}</p>
        </div>
        <ul className="grid max-w-4xl gap-6 sm:grid-cols-3">
          {CARDS.map(([id, CardIcon]) => (
            <li key={id} className="rounded-lg border border-border p-6">
              <CardIcon className="mx-auto size-8 text-primary" aria-hidden />
              <h3 className="mt-3 font-semibold">{t(`forecasts.cards.${id}`)}</h3>
              <p className="mt-1 text-sm text-text-muted">{t(`forecasts.cards.${id}Text`)}</p>
            </li>
          ))}
        </ul>
        {administrator ? (
          <Button onPress={() => setConfiguring(true)}>{t("forecasts.configureNow")}</Button>
        ) : (
          <p>{t("forecasts.askAdministrator")}</p>
        )}
        {dialog}
      </section>
    );

  const go = (patch: Partial<ForecastFilter>) => {
    const next = { ...filter, ...patch };
    const query = new URLSearchParams({
      ...(next.measure ? { measure: next.measure } : {}),
      ...(next.year ? { year: next.year } : {}),
      ...(next.node !== hierarchy.id ? { node: next.node } : {}),
      ...(next.archived ? { archived: "1" } : {}),
    });
    router.push(query.size ? `${path}?${query}` : path);
  };
  const groups = new Map<string, ForecastLine[]>();
  for (const line of lines) {
    const key = JSON.stringify([line.name.toLowerCase(), line.measure, line.unit]);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const query = filter.node === hierarchy.id ? "" : `?node=${encodeURIComponent(filter.node)}`;
  return (
    <section className="min-h-full bg-bg text-text">
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface p-3">
        <select
          className={controlClass}
          aria-label={t("forecasts.type")}
          value={filter.measure}
          onChange={(event) => go({ measure: event.target.value })}
        >
          <option value="">{t("forecasts.allTypes")}</option>
          <option value="revenue">{t("forecasts.measure.revenue")}</option>
          <option value="quantity">{t("forecasts.measure.quantity")}</option>
        </select>
        <select
          className={controlClass}
          aria-label={t("forecasts.year")}
          value={filter.year}
          onChange={(event) => go({ year: event.target.value })}
        >
          <option value="">{t("forecasts.allYears")}</option>
          {years.map((year) => (
            <option key={year} value={year}>
              {labels.year(year)}
            </option>
          ))}
        </select>
        <select
          className={controlClass}
          aria-label={t(
            settings.hierarchy === "territories" ? "forecasts.territoryRow" : "forecasts.viewer",
          )}
          value={filter.node}
          onChange={(event) => go({ node: event.target.value })}
        >
          {[...forecastNodes(hierarchy)].map((node) => (
            <option key={node.id} value={node.id}>
              {labels.node(node)}
            </option>
          ))}
        </select>
        {(hasArchived || filter.archived) && (
          <Checkbox
            label={t("forecasts.showArchived")}
            isSelected={filter.archived}
            onChange={(archived) => go({ archived })}
          />
        )}
        <span className="ml-auto flex gap-3">
          {administrator && (
            <Button variant="secondary" onPress={() => setConfiguring(true)}>
              {t("forecasts.configure")}
            </Button>
          )}
          {manages && (
            <Link href={`${path}/create`} variant="primary">
              {t("forecasts.create")}
            </Link>
          )}
        </span>
      </header>
      {lines.length === 0 && (
        <EmptyState
          title={t("forecasts.empty")}
          description={t(years.length || !manages ? "forecasts.emptyText" : "forecasts.emptyFirst")}
        />
      )}
      <div className="space-y-5 p-4">
        {[...groups].map(([key, group]) => {
          const [first] = group;
          if (!first) return null;
          return (
            <section
              key={key}
              aria-label={first.name}
              className="overflow-x-auto rounded-lg border border-border bg-surface"
            >
              <h2 className="px-3 pt-3 font-semibold">{first.name}</h2>
              <p className="px-3 pb-2 text-sm text-text-muted">
                {t(`forecasts.measure.${first.measure}`)} · {labels.unit(first.unit)}
              </p>
              <table className="w-full border-collapse text-md">
                <thead className="border-b border-border text-sm text-text-muted">
                  <tr>
                    <th className="px-3 py-2 text-left font-normal">{t("forecasts.period")}</th>
                    {(["target", "achieved", "achievedPercent", "gap", "open"] as const).map(
                      (column) => (
                        <th key={column} className="px-3 py-2 text-right font-normal">
                          {t(`forecasts.${column}`)}
                        </th>
                      ),
                    )}
                    {manages && <td />}
                  </tr>
                </thead>
                <tbody>
                  {group.map((line) => (
                    <Line
                      key={line.id}
                      line={line}
                      path={path}
                      query={query}
                      manages={manages}
                      actions={actions}
                    />
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      {dialog}
    </section>
  );
}

const CARDS: readonly ["target" | "track" | "analyze", Icon][] = [
  ["target", Icons.target],
  ["track", Icons.activity],
  ["analyze", Icons.barChart],
];

const cell = "px-3 py-2 text-right whitespace-nowrap tabular-nums";

function Line({
  line,
  path,
  query,
  manages,
  actions,
}: {
  line: ForecastLine;
  path: string;
  /** Keeps the chosen role or user on the forecast's own page. */
  query: string;
  manages: boolean;
  actions: ForecastActions;
}) {
  const labels = useForecastLabels();
  const { t, format } = labels;
  const amount = (value: number) => labels.amount(value, line.measure, line.currency);
  const title = labels.title(line);
  const closed = line.state === "completed" || line.state === "archived";
  return (
    <tr className="border-b border-border last:border-0">
      <th scope="row" className="px-3 py-2 text-left font-normal">
        <Link href={`${path}/${line.id}${query}`}>{labels.span(line)}</Link>{" "}
        <Badge variant={STATE_BADGE[line.state]}>{t(`forecasts.state.${line.state}`)}</Badge>
        {line.locked && !closed && <Badge>{t("forecasts.locked")}</Badge>}
        <span className="block text-sm text-text-muted">
          {t("forecasts.dates", {
            from: formatDate(line.from, format),
            to: formatDate(line.to, format),
          })}
        </span>
      </th>
      <td className={cell}>
        {line.target === null ? "–" : amount(line.target)}
        {line.mismatch !== null && (
          <span
            className="block text-sm text-warning"
            title={t("forecasts.mismatch", {
              split: amount(line.mismatch),
              target: amount(line.target ?? 0),
            })}
          >
            {t("forecasts.mismatchTitle")}
          </span>
        )}
      </td>
      <td className={cell}>{amount(line.achieved.value)}</td>
      <td className={cell}>{labels.percent(line.achieved.value, line.target)}</td>
      <td className={cell}>
        {line.target === null ? "–" : amount(line.target - line.achieved.value)}
      </td>
      <td className={cell}>
        {amount(line.open.value)}
        {line.measure === "revenue" && (
          <span className="block text-sm text-text-muted">
            {t("forecasts.count", { count: line.open.count })}
          </span>
        )}
      </td>
      {manages && (
        <td className="px-3 py-2 text-right whitespace-nowrap">
          <span className="inline-flex items-center gap-3">
            {!closed && <Link href={`${path}/${line.id}/edit`}>{t("common.actions.edit")}</Link>}
            {line.state !== "archived" && (
              <Link href={`${path}/create?clone=${line.id}`}>{t("forecasts.clone")}</Link>
            )}
            <DeleteForecast id={line.id} name={title} remove={actions.remove} />
          </span>
        </td>
      )}
    </tr>
  );
}
