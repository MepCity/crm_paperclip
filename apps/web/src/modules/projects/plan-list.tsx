"use client";

import { formatDate } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { MILESTONES, TASK_ORDER } from "@crm/core/records/projects";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useDeleteRecords, useUpdateRecord, useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import type { PlanViewProps } from "./plan-card";
import { lengthOf, type PlanTask, planGroups } from "./plan-model";
import { useChangeFailed, useFields, useRefreshProject } from "./use-plan";

/** The tasks of the project under their milestones, in the order people give them. */
export function PlanList({
  project,
  tasks,
  milestones,
  rights,
  taskHref,
  onEditTask,
  onNewTask,
  onEditMilestone,
  onLogTime,
}: PlanViewProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = useUserNames();
  const fields = useFields("Tasks");
  const update = useUpdateRecord("Tasks");
  const removeTasks = useDeleteRecords("Tasks");
  const removeMilestones = useDeleteRecords(MILESTONES);
  const refresh = useRefreshProject(project.id);
  const failed = useChangeFailed();
  const [removing, setRemoving] = useState<{ record: RecordData; milestone: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const subjects = new Map(tasks.map(({ id, subject }) => [id, subject]));
  const status = fields.get("Status");

  const change = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      failed(error);
    } finally {
      refresh();
      setBusy(false);
    }
  };
  /** Two tasks change places; an order neither had yet is given to both. */
  const swap = (a: PlanTask, b: PlanTask) =>
    change(async () => {
      const place = ({ record, id }: PlanTask) =>
        Number(record.fields[TASK_ORDER] ?? tasks.findIndex((task) => task.id === id) + 1);
      const [first, second] = [place(a), place(b)];
      await update.mutateAsync({ id: a.id, input: { [TASK_ORDER]: second } });
      await update.mutateAsync({ id: b.id, input: { [TASK_ORDER]: first } });
    });
  const day = (value: unknown) =>
    typeof value === "string" && value ? formatDate(value, format) : "—";

  return (
    <div className="overflow-x-auto">
      <table className="project-table">
        <thead>
          <tr>
            <th>{t("projects.plan.done")}</th>
            <th>{fields.get("Subject")?.label}</th>
            <th>{fields.get("Owner")?.label}</th>
            <th>{status?.label}</th>
            <th>{t("metadata.fields.Start_Date")}</th>
            <th>{t("metadata.fields.Due_Date")}</th>
            <th>{t("projects.plan.length")}</th>
            <th>{t("projects.plan.dependsOn")}</th>
            <th>
              <span className="sr-only">{t("projects.plan.actions")}</span>
            </th>
          </tr>
        </thead>
        {planGroups(tasks, milestones).map(({ milestone, tasks: rows }) => {
          const name = milestone
            ? String(milestone.fields.Milestone_Name ?? "")
            : t("projects.plan.noMilestone");
          return (
            <tbody key={milestone?.id ?? "none"}>
              <tr className="project-group">
                <th colSpan={8} scope="rowgroup">
                  {milestone ? <Icons.target aria-hidden className="mr-1 inline size-4" /> : null}
                  {name}
                  <span className="project-group-note">
                    {milestone?.fields.Due_Date ? `${day(milestone.fields.Due_Date)} · ` : ""}
                    {t("projects.plan.doneOf", {
                      done: rows.filter(({ done }) => done).length,
                      all: rows.length,
                    })}
                  </span>
                </th>
                <td className="project-actions">
                  {rights.createTasks ? (
                    <Button
                      variant="icon"
                      size="compact"
                      aria-label={t("projects.plan.newTaskIn", { name })}
                      onPress={() => onNewTask({ Milestone__s: milestone?.id ?? null })}
                    >
                      <Icons.plus aria-hidden className="size-4" />
                    </Button>
                  ) : null}
                  {milestone && rights.editor ? (
                    <>
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("projects.plan.editNamed", { name })}
                        onPress={() => onEditMilestone(milestone)}
                      >
                        <Icons.fieldEdit aria-hidden className="size-4" />
                      </Button>
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("projects.plan.deleteNamed", { name })}
                        onPress={() => setRemoving({ record: milestone, milestone: true })}
                      >
                        <Icons.close aria-hidden className="size-4" />
                      </Button>
                    </>
                  ) : null}
                </td>
              </tr>
              {rows.map((task, index) => {
                const { record, subject, days, after, done } = task;
                const mayEdit = rights.mayEditTask(record);
                const [above, below] = [rows[index - 1], rows[index + 1]];
                return (
                  <tr key={task.id} data-done={done || undefined}>
                    <td>
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={!mayEdit || busy}
                        aria-label={t("projects.plan.markDone", { name: subject })}
                        onChange={() =>
                          void change(() =>
                            update.mutateAsync({
                              id: task.id,
                              input: { Status: done ? "In Progress" : "Completed" },
                            }),
                          )
                        }
                      />
                    </td>
                    <td>
                      <Link href={taskHref(task.id)} variant="body" className="project-subject">
                        {subject}
                      </Link>
                    </td>
                    <td>{names[String(record.fields.Owner)] ?? ""}</td>
                    <td>
                      {status?.picklist?.find(
                        ({ storedValue }) => storedValue === record.fields.Status,
                      )?.displayValue ?? ""}
                    </td>
                    <td>{day(record.fields.Start_Date__s)}</td>
                    <td>{day(record.fields.Due_Date)}</td>
                    <td className="whitespace-nowrap">
                      {days ? t("projects.plan.days", { count: lengthOf(days) }) : "—"}
                    </td>
                    <td>{after.flatMap((id) => subjects.get(id) ?? []).join(", ") || "—"}</td>
                    <td className="project-actions">
                      {mayEdit ? (
                        <>
                          <Button
                            variant="icon"
                            size="compact"
                            isDisabled={!above || busy || !rights.mayEditTask(above.record)}
                            aria-label={t("projects.plan.moveUp", { name: subject })}
                            onPress={() => above && void swap(task, above)}
                          >
                            <Icons.chevronUp aria-hidden className="size-4" />
                          </Button>
                          <Button
                            variant="icon"
                            size="compact"
                            isDisabled={!below || busy || !rights.mayEditTask(below.record)}
                            aria-label={t("projects.plan.moveDown", { name: subject })}
                            onPress={() => below && void swap(task, below)}
                          >
                            <Icons.chevronDown aria-hidden className="size-4" />
                          </Button>
                        </>
                      ) : null}
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("projects.time.newFor", { name: subject })}
                        onPress={() => onLogTime(task.id)}
                      >
                        <Icons.clock aria-hidden className="size-4" />
                      </Button>
                      {mayEdit ? (
                        <Button
                          variant="icon"
                          size="compact"
                          aria-label={t("projects.plan.editNamed", { name: subject })}
                          onPress={() => onEditTask(record)}
                        >
                          <Icons.fieldEdit aria-hidden className="size-4" />
                        </Button>
                      ) : null}
                      {rights.mayDeleteTask(record) ? (
                        <Button
                          variant="icon"
                          size="compact"
                          aria-label={t("projects.plan.deleteNamed", { name: subject })}
                          onPress={() => setRemoving({ record, milestone: false })}
                        >
                          <Icons.close aria-hidden className="size-4" />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
      {removing ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t(
            removing.milestone ? "projects.plan.deleteMilestone" : "projects.plan.deleteTask",
          )}
          message={t(
            removing.milestone
              ? "projects.plan.deleteMilestoneText"
              : "projects.plan.deleteTaskText",
            {
              name: String(
                removing.record.fields[removing.milestone ? "Milestone_Name" : "Subject"] ?? "",
              ),
            },
          )}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={() =>
            change(async () => {
              await (removing.milestone ? removeMilestones : removeTasks).mutateAsync([
                removing.record.id,
              ]);
              setRemoving(null);
            })
          }
        />
      ) : null}
    </div>
  );
}
