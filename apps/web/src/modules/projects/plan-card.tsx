"use client";

import { formatDate } from "@crm/core/format";
import type { RecordData, RecordInput } from "@crm/core/records";
import { useState } from "react";
import { type BoardColumn, RecordBoard } from "@/components/records/board/record-board";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { useSavedSettings } from "@/components/records/presentations/use-saved-settings";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUpdateRecord, useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { MilestoneDialog } from "./milestone-dialog";
import { PlanList } from "./plan-list";
import type { PlanTask } from "./plan-model";
import { PlanTimeline } from "./plan-timeline";
import { TaskDialog } from "./task-dialog";
import { TimeDialog } from "./time-dialog";
import {
  useChangeFailed,
  useFields,
  useProjectPlan,
  useProjectRights,
  useRefreshProject,
} from "./use-plan";
import "@/components/parts.css";

export interface PlanViewProps {
  project: RecordData;
  tasks: readonly PlanTask[];
  milestones: readonly RecordData[];
  rights: ReturnType<typeof useProjectRights>;
  taskHref: (id: string) => string;
  onEditTask: (task: RecordData) => void;
  onNewTask: (initial: RecordInput) => void;
  onEditMilestone: (milestone: RecordData) => void;
  onLogTime: (taskId: string) => void;
  refetchTasks: () => Promise<readonly PlanTask[]>;
}

const VIEWS = ["board", "timeline", "list"] as const;
type Open =
  | { kind: "task"; task?: RecordData; initial?: RecordInput }
  | { kind: "milestone"; milestone?: RecordData }
  | { kind: "time"; taskId: string };

/** The tasks of the project by status. A card moves to another column or is changed in its form. */
function PlanBoard({
  project,
  tasks,
  milestones,
  rights,
  taskHref,
  onEditTask,
  onNewTask,
}: PlanViewProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = useUserNames();
  const update = useUpdateRecord("Tasks");
  const refresh = useRefreshProject(project.id);
  const failed = useChangeFailed();
  const statuses = useFields("Tasks").get("Status")?.picklist ?? [];
  const milestoneNames = new Map(
    milestones.map(({ id, fields }) => [id, String(fields.Milestone_Name ?? "")]),
  );
  const columns: BoardColumn[] = statuses.map(({ storedValue, displayValue }) => {
    const own = tasks.filter(({ record }) => record.fields.Status === storedValue);
    return {
      key: storedValue,
      label: displayValue,
      count: own.length,
      cards: own.map(({ id, record, subject, days, milestone }) => {
        const mayEdit = rights.mayEditTask(record);
        return {
          id,
          locked: !mayEdit,
          rows: [
            { text: subject, href: taskHref(id) },
            ...(milestone && milestoneNames.has(milestone)
              ? [{ text: milestoneNames.get(milestone) ?? "" }]
              : []),
            { text: names[String(record.fields.Owner)] ?? "" },
            ...(days
              ? [{ text: `${formatDate(days.start, format)} – ${formatDate(days.end, format)}` }]
              : []),
          ],
          ...(mayEdit
            ? {
                actions: (
                  <footer className="record-board-card-actions">
                    <Button
                      variant="icon"
                      size="compact"
                      aria-label={t("projects.plan.editNamed", { name: subject })}
                      onPress={() => onEditTask(record)}
                    >
                      <Icons.fieldEdit aria-hidden className="size-4" />
                    </Button>
                  </footer>
                ),
              }
            : {}),
        };
      }),
    };
  });
  return (
    <div data-project-board>
      <RecordBoard
        columns={columns}
        createLabel={t("projects.plan.newTask")}
        onCreate={rights.createTasks ? (Status) => onNewTask({ Status }) : undefined}
        onMove={async (id, _from, Status) => {
          try {
            await update.mutateAsync({ id, input: { Status } });
            refresh();
            return "moved";
          } catch (error) {
            failed(error);
            return "cancelled";
          }
        }}
      />
    </div>
  );
}

/** Milestones and tasks of a project, as a board, on a calendar or as a list. */
export function PlanCardBody({
  project,
  taskHref,
}: {
  project: RecordData;
  taskHref: (id: string) => string;
}) {
  const t = useUiTranslations();
  const plan = useProjectPlan(project.id);
  useReportRelatedCount(plan.isLoading || plan.isError ? undefined : plan.tasks.length);
  const rights = useProjectRights(project);
  const [settings, change] = useSavedSettings<{ view: string }>("projects.plan", { view: "list" });
  const [open, setOpen] = useState<Open | null>(null);
  const view = VIEWS.find((item) => item === settings.view) ?? "list";
  if (plan.isError) return <RelatedRecordsListError />;
  if (plan.isLoading)
    return (
      <p className="py-8 text-center text-md text-text-empty">{t("records.utilities.loading")}</p>
    );
  const props: PlanViewProps = {
    project,
    tasks: plan.tasks,
    milestones: plan.milestones,
    rights,
    taskHref,
    onEditTask: (task) => setOpen({ kind: "task", task }),
    onNewTask: (initial) => setOpen({ kind: "task", initial }),
    onEditMilestone: (milestone) => setOpen({ kind: "milestone", milestone }),
    onLogTime: (taskId) => setOpen({ kind: "time", taskId }),
    refetchTasks: plan.refetchTasks,
  };
  const close = () => setOpen(null);
  const View = { board: PlanBoard, timeline: PlanTimeline, list: PlanList }[view];
  return (
    <div className="relative flex flex-col gap-3 px-2 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <fieldset className="flex gap-1">
          <legend className="sr-only">{t("projects.plan.view")}</legend>
          {VIEWS.map((item) => (
            <Button
              key={item}
              variant={item === view ? "relatedAction" : "secondary"}
              size="relatedAction"
              aria-pressed={item === view}
              onPress={() => change({ view: item })}
            >
              {t(`projects.plan.${item}`)}
            </Button>
          ))}
        </fieldset>
        <span className="flex-1" />
        {rights.editor ? (
          <Button
            variant="relatedAction"
            size="relatedAction"
            onPress={() => setOpen({ kind: "milestone" })}
          >
            {t("projects.plan.newMilestone")}
          </Button>
        ) : null}
        {rights.createTasks ? (
          <Button
            variant="relatedAction"
            size="relatedAction"
            onPress={() => setOpen({ kind: "task" })}
          >
            {t("projects.plan.newTask")}
          </Button>
        ) : null}
      </div>
      {plan.tasks.length || plan.milestones.length ? (
        <View {...props} />
      ) : (
        <p className="py-6 text-center text-md text-text-empty">{t("projects.plan.empty")}</p>
      )}
      {open?.kind === "task" ? (
        <TaskDialog
          project={project}
          {...(open.task ? { task: open.task } : {})}
          {...(open.initial ? { initial: open.initial } : {})}
          tasks={plan.tasks}
          milestones={plan.milestones}
          userId={rights.userId}
          onClose={close}
        />
      ) : null}
      {open?.kind === "milestone" ? (
        <MilestoneDialog
          projectId={project.id}
          {...(open.milestone ? { milestone: open.milestone } : {})}
          sequence={plan.milestones.length + 1}
          onClose={close}
        />
      ) : null}
      {open?.kind === "time" ? (
        <TimeDialog
          project={project}
          tasks={plan.tasks}
          taskId={open.taskId}
          rights={rights}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
