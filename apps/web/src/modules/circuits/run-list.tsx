"use client";

import { type CircuitRunSummary, RUN_STATUSES } from "@crm/core/circuits/model";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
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
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { panelClass } from "@/modules/functions/shared";
import { CircuitTabs, RunBadge, useDuration } from "./shared";

/** Everything circuits did, the newest first. */
export function CircuitRunList({
  orgSlug,
  runs,
  circuits,
  users,
  filter,
}: {
  orgSlug: string;
  runs: readonly CircuitRunSummary[];
  circuits: readonly Named[];
  users: readonly Named[];
  filter: { circuit: string; status: string };
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const duration = useDuration();
  const page = `/crm/${orgSlug}/settings/circuits/runs`;
  const show = (next: Partial<typeof filter>) => {
    const wanted = Object.entries({ ...filter, ...next }).filter(([, value]) => value);
    router.push(wanted.length ? `${page}?${new URLSearchParams(wanted)}` : page);
  };
  return (
    <section aria-label={t("circuits.runs")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("circuits.title")}</h2>
      <CircuitTabs orgSlug={orgSlug} current="runs" />
      <p className="text-md text-text-muted">{t("circuits.runsAbout")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Choice
          hideLabel
          label={t("circuits.filterCircuit")}
          value={filter.circuit}
          options={[{ id: "", label: t("circuits.allCircuits") }].concat(
            circuits.map(({ id, name }) => ({ id, label: name })),
          )}
          onChange={(circuit) => show({ circuit })}
        />
        <Choice
          hideLabel
          label={t("circuits.filterStatus")}
          value={filter.status}
          options={[{ id: "", label: t("circuits.allStatuses") }].concat(
            RUN_STATUSES.map((id) => ({ id, label: t(`circuits.runStatus.${id}`) })),
          )}
          onChange={(status) => show({ status })}
        />
        <Button variant="secondary" onPress={() => router.refresh()}>
          {t("automation.refresh")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("circuits.name")}</TableHead>
            <TableHead>{t("circuits.runName")}</TableHead>
            <TableHead>{t("circuits.startedAt")}</TableHead>
            <TableHead>{t("circuits.endedAt")}</TableHead>
            <TableHead>{t("circuits.duration")}</TableHead>
            <TableHead>{t("circuits.startedBy")}</TableHead>
            <TableHead>{t("automation.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={7} emptyMessage={t("circuits.noRuns")}>
          {runs.map((run) => (
            <TableRow key={run.id}>
              <TableCell>
                <Link href={`${page}/${run.id}`}>{run.circuitName}</Link>
              </TableCell>
              <TableCell>{run.name}</TableCell>
              <TableCell>{formatDateTime(run.createdAt, format)}</TableCell>
              <TableCell>{run.finishedAt && formatDateTime(run.finishedAt, format)}</TableCell>
              <TableCell>{duration(run.createdAt, run.finishedAt)}</TableCell>
              <TableCell>
                {t(`circuits.source.${run.source}`)}
                <span className="block text-sm text-text-muted">
                  {t("circuits.as", {
                    name:
                      users.find(({ id }) => id === run.userId)?.name ?? t("automation.unknown"),
                  })}
                </span>
              </TableCell>
              <TableCell>
                <RunBadge status={run.status} />
                {run.reason && (
                  <span className="block text-sm text-text-muted">
                    {t(`circuits.reason.${run.reason}`)}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
