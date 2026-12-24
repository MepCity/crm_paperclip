"use client";

import { REVIEW_STATES, type ReviewUsage } from "@crm/core/approvals/usage-model";
import { formatNumber } from "@crm/core/format";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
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
import { durationText } from "@/modules/blueprints/duration-text";
import { panelClass } from "@/modules/functions/shared";
import { useReasonName } from "./reason-name";
import { ReviewTabs } from "./review-tabs";

function Report({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      <p className="max-w-3xl text-sm text-text-muted">{hint}</p>
      {children}
    </section>
  );
}

function Grid({
  heads,
  rows,
  empty,
}: {
  heads: readonly string[];
  rows: readonly { id: string; cells: readonly ReactNode[] }[];
  empty: string;
}) {
  return (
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
  );
}

/** The four reports about what the review processes did. */
export function ReviewAnalysis({
  orgSlug,
  usage,
  module,
  processId,
  labels,
}: {
  orgSlug: string;
  usage: ReviewUsage;
  /** What is being shown; empty means everything. */
  module: string;
  processId: string;
  /** Field labels by module and API name. */
  labels: Readonly<Record<string, Readonly<Record<string, string>>>>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const reasonName = useReasonName();
  const number = (value: number) => formatNumber(value, format);
  const time = (seconds: number | null) =>
    seconds === null ? "—" : durationText(seconds, format.language ?? format.locale);
  const show = (next: { module: string; process: string }) => {
    const query = new URLSearchParams(Object.entries(next).filter(([, value]) => value));
    router.push(`/crm/${orgSlug}/settings/review-processes/analysis?${query}`);
  };
  const processName = ({ name, deleted }: { name: string; deleted: boolean }) =>
    deleted ? t("approvals.analysis.deletedName", { name }) : name;
  const processes = new Map(usage.processes.map((process) => [process.id, process]));
  const states = REVIEW_STATES.filter((state) => usage.states[state] > 0);
  const head = (key: "records" | "field" | "approved" | "rejected" | "reasonHead" | "process") =>
    t(`approvals.analysis.${key}`);
  return (
    <section aria-label={t("approvals.analysis.title")} className={panelClass}>
      <ReviewTabs orgSlug={orgSlug} current="analysis" />
      <h2 className="text-xl font-semibold text-text">{t("approvals.analysis.title")}</h2>
      <p className="text-md text-text-muted">{t("approvals.analysis.intro")}</p>
      <div className="flex flex-wrap gap-4">
        <Choice
          label={t("approvals.columns.module")}
          value={module}
          options={[
            { id: "", label: t("approvals.allModules") },
            ...[...new Set(usage.processes.map((process) => process.module))]
              .map((id) => ({ id, label: display.getModulePlural(id) }))
              .sort((a, b) => a.label.localeCompare(b.label)),
          ]}
          onChange={(next) => show({ module: next, process: "" })}
        />
        <Choice
          label={head("process")}
          value={processId}
          options={[
            { id: "", label: t("approvals.analysis.allProcesses") },
            ...usage.processes
              .filter((process) => !module || process.module === module)
              .map((process) => ({ id: process.id, label: processName(process) })),
          ]}
          onChange={(next) => show({ module, process: next })}
        />
      </div>
      <div className="space-y-8 pt-2">
        <Report title={t("approvals.analysis.states")} hint={t("approvals.analysis.statesHint")}>
          <Grid
            heads={[t("approvals.columns.status"), head("records")]}
            empty={t("approvals.analysis.none")}
            rows={states.map((state) => ({
              id: state,
              cells: [
                <span key="name">
                  {t(`approvals.analysis.state.${state}`)}
                  {state === "closed" && (
                    <span className="block text-text-muted">
                      {t("approvals.analysis.closedHint")}
                    </span>
                  )}
                </span>,
                number(usage.states[state]),
              ],
            }))}
          />
        </Report>
        <Report title={t("approvals.analysis.fields")} hint={t("approvals.analysis.fieldsHint")}>
          {usage.decisionsWithoutFields > 0 && (
            <p role="note" className="text-sm text-text">
              {t("approvals.analysis.older", { count: usage.decisionsWithoutFields })}
            </p>
          )}
          <Grid
            heads={[
              ...[t("approvals.columns.module"), head("field")],
              ...[head("approved"), head("rejected")],
            ]}
            empty={t("approvals.analysis.noFields")}
            rows={usage.fields.map((row) => ({
              id: `${row.module}.${row.field}`,
              cells: [
                display.getModulePlural(row.module),
                display.getFieldLabel(row.module, {
                  apiName: row.field,
                  label: labels[row.module]?.[row.field] ?? row.field.replaceAll("_", " "),
                }),
                number(row.approved),
                number(row.rejected),
              ],
            }))}
          />
        </Report>
        <Report title={t("approvals.analysis.reasons")} hint={t("approvals.analysis.reasonsHint")}>
          <Grid
            heads={[head("reasonHead"), head("records")]}
            empty={t("approvals.analysis.noRejections")}
            rows={usage.reasons.map(({ reason, name, earlier, active, records }) => ({
              id: reason ?? "",
              cells: [
                reason ? (
                  <span key="name">
                    {active
                      ? reasonName({ id: reason, name })
                      : t("approvals.analysis.closedReason", {
                          name: reasonName({ id: reason, name }),
                        })}
                    {earlier.length > 0 && (
                      <span className="block text-text-muted">
                        {t("approvals.analysis.earlier", {
                          names: earlier
                            .map((other) => reasonName({ id: reason, name: other }))
                            .join(", "),
                        })}
                      </span>
                    )}
                  </span>
                ) : (
                  t("approvals.analysis.noReason")
                ),
                number(records),
              ],
            }))}
          />
        </Report>
        <Report title={t("approvals.analysis.waits")} hint={t("approvals.analysis.waitsHint")}>
          <Grid
            heads={[
              ...[head("process"), t("approvals.columns.module")],
              ...(["average", "longest", "rounds", "open", "longestOpen"] as const).map((key) =>
                t(`approvals.analysis.${key}`),
              ),
            ]}
            empty={t("approvals.analysis.none")}
            rows={usage.waits.map((row) => {
              const process = processes.get(row.processId);
              return {
                id: row.processId,
                cells: [
                  process ? processName(process) : "",
                  process ? display.getModulePlural(process.module) : "",
                  time(row.average),
                  time(row.longest),
                  number(row.rounds),
                  number(row.open),
                  time(row.longestOpen),
                ],
              };
            })}
          />
        </Report>
      </div>
    </section>
  );
}
