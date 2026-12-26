"use client";

import { formatDateTime } from "@crm/core/format";
import type { TrailSummary, TrailVisit } from "@crm/core/path-finder/model";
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
import { useFormat } from "@/lib/format-context";

type VisibleVisit = Pick<TrailVisit, "id" | "stage" | "occurredAt"> & {
  record: { name: string | null; href: string } | null;
};
type VisibleTrail = Omit<TrailSummary, "current"> & { current: VisibleVisit };

export function PathFinderRecords({
  path,
  trails,
  page,
  hasMore,
  visits,
}: {
  path: string;
  trails: readonly VisibleTrail[];
  page: number;
  hasMore: boolean;
  visits?: readonly VisibleVisit[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const href = `${path}?tab=records&page=${page + 1}`;
  if (visits)
    return (
      <div className="space-y-3">
        <Link href={href}>{t("common.actions.back")}</Link>
        <Table label={t("modules.pathFinder.visits")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("modules.pathFinder.stage")}</TableHead>
              <TableHead>{t("modules.pathFinder.enteredAt")}</TableHead>
              <TableHead>{t("modules.pathFinder.record")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={3} emptyMessage={t("modules.pathFinder.noTrails")}>
            {visits.map((visit) => {
              const linked = visit.record;
              return (
                <TableRow key={visit.id}>
                  <TableCell>{visit.stage}</TableCell>
                  <TableCell>{formatDateTime(visit.occurredAt, format)}</TableCell>
                  <TableCell>
                    {linked ? <Link href={linked.href}>{linked.name ?? "—"}</Link> : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("modules.pathFinder.record")}</TableHead>
            <TableHead>{t("modules.pathFinder.startedAt")}</TableHead>
            <TableHead>{t("modules.pathFinder.previousStage")}</TableHead>
            <TableHead>{t("modules.pathFinder.currentStage")}</TableHead>
            <TableHead>{t("modules.pathFinder.enteredAt")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("modules.pathFinder.noTrails")}>
          {trails.map(({ id, startedAt, previous, current }) => (
            <TableRow key={id}>
              <TableCell>
                <Link href={`${href}&trail=${id}`}>{current.record?.name ?? "—"}</Link>
              </TableCell>
              <TableCell>{formatDateTime(startedAt, format)}</TableCell>
              <TableCell>{previous ?? "—"}</TableCell>
              <TableCell>{current.stage}</TableCell>
              <TableCell>{formatDateTime(current.occurredAt, format)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <nav aria-label={t("modules.pathFinder.trails")} className="flex justify-end gap-3">
        {page > 0 && (
          <Link href={`${path}?tab=records&page=${page}`}>{t("records.list.previous")}</Link>
        )}
        {hasMore && (
          <Link href={`${path}?tab=records&page=${page + 2}`}>{t("records.list.next")}</Link>
        )}
      </nav>
    </div>
  );
}
