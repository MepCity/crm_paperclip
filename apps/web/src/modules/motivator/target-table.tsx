"use client";

import { formatPercent } from "@crm/core/format";
import type { TargetView } from "@crm/core/motivator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useFormat } from "@/lib/format-context";
import { Hidden, StateBadge, useMotivatorText } from "./shared";

/** One target in its running period: who has to reach what, and how far they are. */
export function TargetTable({ target, currency }: { target: TargetView; currency: string }) {
  const { t, points, span, holder } = useMotivatorText(currency);
  const format = useFormat();
  return (
    <section aria-label={target.name} className="space-y-2">
      <h3 className="text-lg font-semibold text-text">{target.name}</h3>
      <p className="text-sm text-text-muted">
        {[target.kpi, t(`motivator.units.${target.unit}`), span(target)].join(" · ")}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("motivator.target.holder")}</TableHead>
            <TableHead>{t("motivator.target.achieved")}</TableHead>
            <TableHead>{t("motivator.target.goal")}</TableHead>
            <TableHead>{t("motivator.target.progress")}</TableHead>
            <TableHead>{t("motivator.target.state")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {target.rows.map((row) => {
            const share = row.achieved === null ? null : row.achieved / row.goal;
            const name = holder(row.kind, row.name);
            return (
              <TableRow key={row.node}>
                <TableCell>
                  {name}
                  {row.kind !== "company" && row.kind !== "user" && (
                    <span className="ms-2 text-sm text-text-muted">
                      {t(`motivator.nodes.${row.kind}`)}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {row.achieved === null ? <Hidden /> : points(row.achieved, target.measure)}
                </TableCell>
                <TableCell>{points(row.goal, target.measure)}</TableCell>
                <TableCell>
                  {share !== null && (
                    <span className="flex items-center gap-2">
                      <progress
                        aria-label={`${target.name}: ${name}`}
                        className="h-2 w-32 accent-primary"
                        max={1}
                        value={Math.min(Math.max(share, 0), 1)}
                      />
                      <span className="text-sm tabular-nums">{formatPercent(share, format)}</span>
                    </span>
                  )}
                </TableCell>
                <TableCell>{row.state && <StateBadge state={row.state} />}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
