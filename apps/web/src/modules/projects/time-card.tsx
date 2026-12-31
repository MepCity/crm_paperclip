"use client";

import { formatDate, formatNumber } from "@crm/core/format";
import type { FieldValue, RecordData } from "@crm/core/records";
import { TIME_LOGS } from "@crm/core/records/projects";
import { useState } from "react";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useDeleteRecords, useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { TimeDialog } from "./time-dialog";
import {
  useChangeFailed,
  useFields,
  useProjectPlan,
  useProjectRights,
  useRefreshProject,
  useTimeLogs,
} from "./use-plan";
import "@/components/parts.css";

const nameOf = (value: FieldValue | undefined) =>
  value && typeof value === "object" && "name" in value ? String(value.name ?? "") : "";

/** The time records of the project, with the hours spent against the hours budgeted. */
export function TimeCardBody({ project }: { project: RecordData }) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = useUserNames();
  const fields = useFields(TIME_LOGS);
  const logs = useTimeLogs(project.id);
  const plan = useProjectPlan(project.id);
  useReportRelatedCount(logs.data?.length, logs.isError || plan.isError);
  const rights = useProjectRights(project);
  const remove = useDeleteRecords(TIME_LOGS);
  const refresh = useRefreshProject(project.id);
  const failed = useChangeFailed();
  const [editing, setEditing] = useState<RecordData | "new" | null>(null);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  if (logs.isError || plan.isError) return <RelatedRecordsListError />;

  const rows = [...(logs.data ?? [])].sort((a, b) =>
    String(b.fields.Log_Date).localeCompare(String(a.fields.Log_Date)),
  );
  const spent = Number(project.fields.Logged_Hours ?? 0);
  const billable = Number(project.fields.Billable_Hours ?? 0);
  const budget = Number(project.fields.Budgeted_Hours ?? 0);
  const number = (value: number) => formatNumber(value, format);
  const subjects = new Map(plan.tasks.map(({ id, subject }) => [id, subject]));
  const taskName = (value: FieldValue | undefined) =>
    (value && typeof value === "object" && "id" in value && subjects.get(String(value.id))) ||
    nameOf(value);
  return (
    <div className="relative flex flex-col gap-3 px-2 pb-2">
      <div className="flex flex-wrap items-center gap-4">
        <p className="text-md">
          {budget
            ? t("projects.time.ofBudget", { spent: number(spent), budget: number(budget) })
            : t("projects.time.spent", { spent: number(spent) })}{" "}
          · {t("projects.time.billable", { hours: number(billable) })}
          {budget && spent > budget ? (
            <strong className="text-danger">
              {" "}
              · {t("projects.time.over", { hours: number(spent - budget) })}
            </strong>
          ) : null}
        </p>
        <span className="flex-1" />
        {plan.tasks.length ? (
          <Button variant="relatedAction" size="relatedAction" onPress={() => setEditing("new")}>
            {t("projects.time.new")}
          </Button>
        ) : null}
      </div>
      {budget ? (
        <div aria-hidden className="project-hours" data-over={spent > budget || undefined}>
          <span style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} />
        </div>
      ) : null}
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="project-table">
            <thead>
              <tr>
                {["Log_Date", "Member", "Task"].map((name) => (
                  <th key={name}>{fields.get(name)?.label}</th>
                ))}
                <th>{t("projects.time.duration")}</th>
                <th>{fields.get("Billable")?.label}</th>
                <th>{fields.get("Note")?.label}</th>
                <th>
                  <span className="sr-only">{t("projects.plan.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((log) => {
                const minutes = Number(log.fields.Minutes ?? 0);
                const day = formatDate(String(log.fields.Log_Date), format);
                const name = `${day}, ${names[String(log.fields.Member)] ?? ""}`;
                return (
                  <tr key={log.id}>
                    <td>{day}</td>
                    <td>{names[String(log.fields.Member)] ?? ""}</td>
                    <td>{taskName(log.fields.Task)}</td>
                    <td>
                      {t("projects.time.length", {
                        hours: Math.floor(minutes / 60),
                        minutes: minutes % 60,
                      })}
                    </td>
                    <td>{t(log.fields.Billable ? "projects.time.yes" : "projects.time.no")}</td>
                    <td>{String(log.fields.Note ?? "")}</td>
                    <td className="project-actions">
                      {rights.mayEditLog(log) ? (
                        <>
                          <Button
                            variant="icon"
                            size="compact"
                            aria-label={t("projects.plan.editNamed", { name })}
                            onPress={() => setEditing(log)}
                          >
                            <Icons.fieldEdit aria-hidden className="size-4" />
                          </Button>
                          <Button
                            variant="icon"
                            size="compact"
                            aria-label={t("projects.plan.deleteNamed", { name })}
                            onPress={() => setRemoving(log)}
                          >
                            <Icons.close aria-hidden className="size-4" />
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-6 text-center text-md text-text-empty">
          {t(logs.isLoading ? "records.utilities.loading" : "projects.time.empty")}
        </p>
      )}
      {editing ? (
        <TimeDialog
          project={project}
          tasks={plan.tasks}
          rights={rights}
          {...(editing === "new"
            ? plan.tasks[0]
              ? { taskId: plan.tasks[0].id }
              : {}
            : { log: editing })}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t("projects.time.delete")}
          message={t("projects.time.deleteText")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={async () => {
            try {
              await remove.mutateAsync([removing.id]);
              setRemoving(null);
            } catch (error) {
              failed(error);
            }
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}
