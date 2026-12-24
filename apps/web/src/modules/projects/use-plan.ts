"use client";

import { ValidationError } from "@crm/core/errors";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { MILESTONES, PROJECTS, TIME_LOGS } from "@crm/core/records/projects";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { recordAllows, useModulePermission } from "@/lib/access";
import { invalidateModuleLists, useAllRecordPages, useModule } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { useCurrentUserId } from "@/lib/preferences";
import { planTasks, sortedMilestones } from "./plan-model";

const PAGE = 100;
const belongsTo = (field: string, id: string): Criteria => ({
  field,
  comparator: "equal",
  value: id,
});
const NONE: readonly RecordData[] = [];

export const useProjectTasks = (projectId: string) =>
  useAllRecordPages("Tasks", {
    viewId: "all-tasks",
    perPage: PAGE,
    filters: belongsTo("What_Id", projectId),
  });

/** The tasks and milestones of a project, in the order of the plan. */
export function useProjectPlan(projectId: string) {
  const tasks = useProjectTasks(projectId);
  const milestones = useAllRecordPages(MILESTONES, {
    viewId: "all-project-milestones",
    perPage: PAGE,
    filters: belongsTo("Project", projectId),
  });
  return {
    tasks: useMemo(() => planTasks(tasks.data ?? NONE), [tasks.data]),
    milestones: useMemo(() => sortedMilestones(milestones.data ?? NONE), [milestones.data]),
    isLoading: tasks.isLoading || milestones.isLoading,
    isError: tasks.isError || milestones.isError,
    refetchTasks: async () => planTasks((await tasks.refetch()).data ?? NONE),
  };
}

export const useTimeLogs = (projectId: string) =>
  useAllRecordPages(TIME_LOGS, {
    viewId: "all-project-time-logs",
    perPage: PAGE,
    filters: belongsTo("Project", projectId),
  });

/** A change of a row changes the totals of the project, so everything of it is read again. */
export function useRefreshProject(projectId: string) {
  const queryClient = useQueryClient();
  const orgSlug = useOrgSlug();
  return () => {
    for (const module of ["Tasks", MILESTONES, TIME_LOGS])
      invalidateModuleLists(queryClient, orgSlug, module);
    invalidateModuleLists(queryClient, orgSlug, PROJECTS, projectId);
  };
}

/** What the reader may do in this project, by profile and by the project itself. */
export function useProjectRights(project: RecordData) {
  const userId = useCurrentUserId() ?? "";
  const editProjects = useModulePermission(PROJECTS, "edit");
  const createTasks = useModulePermission("Tasks", "create");
  const editTasks = useModulePermission("Tasks", "edit");
  const deleteTasks = useModulePermission("Tasks", "delete");
  const editor = editProjects && recordAllows(project.$access, "edit");
  return {
    userId,
    editor,
    createTasks,
    mayEditTask: (task: RecordData) => editTasks && recordAllows(task.$access, "edit"),
    mayDeleteTask: (task: RecordData) => deleteTasks && recordAllows(task.$access, "delete"),
    /** Own time records are everybody's; those of others are the editors'. */
    mayEditLog: (log: RecordData) => editor || log.fields.Member === userId,
  };
}

/** Fields of a module by name, with the labels and options of the reader's language. */
export function useFields(module: string) {
  const query = useModule(module);
  const display = useMetadataDisplayAdapter();
  return useMemo(
    () =>
      new Map(
        (query.data ? display.adaptModule(query.data).fields : []).map((field) => [
          field.apiName,
          field,
        ]),
      ),
    [query.data, display],
  );
}

/** Refuses what no field would take before it is sent, in the words of the record forms. */
export function useCheck(fields: ReadonlyMap<string, FieldDefinition>) {
  const texts = useValidationTexts();
  return (names: readonly string[], values: Readonly<Record<string, FieldValue>>) => {
    const errors = validateRecordForm(
      names.flatMap((name) => fields.get(name) ?? []),
      { ...values },
      (field) => field.label,
      texts,
    );
    if (Object.keys(errors).length)
      throw new ValidationError(
        Object.fromEntries(Object.entries(errors).map(([name, text]) => [name, [text]])),
      );
  };
}

/** Says why a change outside a window was refused. */
export function useChangeFailed() {
  const t = useUiTranslations();
  return (error: unknown) => {
    const fields = (error as { fieldErrors?: Record<string, string[]> } | null)?.fieldErrors;
    const reason = Object.values(fields ?? {})
      .flat()
      .join(" ");
    toast({
      variant: "danger",
      title: t("projects.changeFailed"),
      message: reason || (error instanceof Error ? error.message : ""),
    });
  };
}
