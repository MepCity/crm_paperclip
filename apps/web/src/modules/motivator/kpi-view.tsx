"use client";

import { formatPercent } from "@crm/core/format";
import type { KpiView } from "@crm/core/motivator";
import { type Kpi, TARGET_UNITS, type TargetUnit } from "@crm/core/motivator/model";
import { useEffect, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { loadKpiView } from "./actions";
import { Problem, useMotivatorText } from "./shared";

/** How a measure went over the last periods, and who brought it in now. */
export function KpiViewDialog({
  orgSlug,
  kpi,
  currency,
  onClose,
}: {
  orgSlug: string;
  kpi: Kpi;
  currency: string;
  onClose: () => void;
}) {
  const { t, points, span } = useMotivatorText(currency);
  const format = useFormat();
  const [unit, setUnit] = useState<TargetUnit>("month");
  const [view, setView] = useState<Result<KpiView> | null>(null);
  useEffect(() => {
    let current = true;
    void loadKpiView(orgSlug, kpi.id, unit)
      .catch(() => NO_ANSWER)
      .then((answer) => {
        if (current) setView(answer);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, kpi.id, unit]);
  const shown = view?.ok ? view.value : null;
  const now = shown?.trend.at(-1);
  const most = Math.max(...(shown?.trend.map((one) => one.points) ?? []), 0);
  return (
    <DialogFrame title={kpi.name} onClose={onClose}>
      <div className="w-fit">
        <Choice
          label={t("motivator.kpi.period")}
          value={unit}
          options={TARGET_UNITS.map((id) => ({ id, label: t(`motivator.units.${id}`) }))}
          onChange={setUnit}
        />
      </div>
      <Problem result={view} />
      {!view && <p role="status">{t("common.loading")}</p>}
      {shown && now && (
        <>
          <p>
            <span className="text-2xl font-semibold tabular-nums">
              {points(now.points, shown.measure)}
            </span>{" "}
            <span className="text-sm text-text-muted">
              {t("motivator.kpi.current")}
              {shown.change !== null &&
                ` · ${t("motivator.kpi.change", {
                  change: `${shown.change > 0 ? "+" : ""}${formatPercent(shown.change / 100, format)}`,
                })}`}
            </span>
          </p>
          {shown.partial && <p className="text-sm text-text-muted">{t("motivator.kpi.partial")}</p>}
          <section aria-label={t("motivator.kpi.trend")} className="space-y-2">
            <h3 className="font-semibold text-text">{t("motivator.kpi.trend")}</h3>
            <ul className="space-y-1 text-sm">
              {shown.trend.map((one) => (
                <li key={one.from} className="flex items-center gap-3">
                  <span className="w-48 shrink-0 text-text-muted">{span(one)}</span>
                  <span className="h-3 w-48">
                    <span
                      aria-hidden
                      className="block h-3 rounded-sm bg-primary"
                      style={{ width: `${most > 0 ? Math.max((one.points / most) * 100, 0) : 0}%` }}
                    />
                  </span>
                  <span className="tabular-nums">{points(one.points, shown.measure)}</span>
                </li>
              ))}
            </ul>
          </section>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("motivator.kpi.byUser")}</TableHead>
                <TableHead>{t("motivator.kpi.points")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={2} emptyMessage={t("motivator.kpi.noPoints")}>
              {shown.users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>{user.name || t("motivator.unknown")}</TableCell>
                  <TableCell>{points(user.points, shown.measure)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </DialogFrame>
  );
}
