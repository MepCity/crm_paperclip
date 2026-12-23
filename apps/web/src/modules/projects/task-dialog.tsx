"use client";

import type { FieldDefinition, FieldValue, RecordData, RecordInput } from "@crm/core/records";
import {
  dependenciesOf,
  MILESTONES,
  milestoneOfTask,
  PROJECTS,
  TASK_DEPENDS,
  TASK_MILESTONE,
  TASK_START,
} from "@crm/core/records/projects";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { MultiSelect } from "@/components/ui/multi-select";
import { RecordChoice } from "@/components/ui/record-choice";
import { useUiTranslations } from "@/i18n/client-provider";
import { useCreateRecord, useUpdateRecord, useUsers } from "@/lib/api/client/hooks";
import { ActionDialog } from "../appointments/action-dialog";
import type { PlanTask } from "./plan-model";
import { useCheck, useFields, useRefreshProject } from "./use-plan";

const PLAIN = ["Subject", "Owner", "Status", "Priority", TASK_START, "Due_Date"] as const;

/** A task of the project, new or stored, with its place in the plan. */
export function TaskDialog({
  project,
  task,
  tasks,
  milestones,
  initial = {},
  userId,
  onClose,
}: {
  project: RecordData;
  task?: RecordData;
  tasks: readonly PlanTask[];
  milestones: readonly RecordData[];
  initial?: RecordInput;
  userId: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const fields = useFields("Tasks");
  const users = (useUsers().data ?? []).map(({ userId: id, name, email }) => ({
    id,
    name,
    email: email ?? "",
  }));
  const check = useCheck(fields);
  const create = useCreateRecord("Tasks");
  const update = useUpdateRecord("Tasks");
  const refresh = useRefreshProject(project.id);
  const [values, setValues] = useState<Record<string, FieldValue>>(() => ({
    Owner: userId,
    Status: "Not Started",
    Priority: "Normal",
    ...(task
      ? Object.fromEntries(
          [...PLAIN, "Description"].map((name) => [name, task.fields[name] ?? null]),
        )
      : {}),
    [TASK_MILESTONE]: task ? milestoneOfTask(task.fields) : null,
    [TASK_DEPENDS]: task ? [...dependenciesOf(task.fields)] : [],
    ...initial,
  }));
  const set = (name: string) => (value: FieldValue) =>
    setValues((current) => ({ ...current, [name]: value }));

  const save = async () => {
    check([...PLAIN, "Description"], values);
    const chosen = values[TASK_MILESTONE];
    const input: RecordInput = {
      ...values,
      [TASK_MILESTONE]: typeof chosen === "string" ? { module: MILESTONES, id: chosen } : null,
    };
    if (task) {
      // Only what was changed: somebody else may have moved the task meanwhile.
      const before: Record<string, FieldValue> = {
        ...task.fields,
        [TASK_MILESTONE]: milestoneOfTask(task.fields),
        [TASK_DEPENDS]: [...dependenciesOf(task.fields)],
      };
      const changed = Object.fromEntries(
        Object.entries(input).filter(
          ([name]) => JSON.stringify(values[name] ?? null) !== JSON.stringify(before[name] ?? null),
        ),
      );
      if (Object.keys(changed).length) await update.mutateAsync({ id: task.id, input: changed });
    } else {
      await create.mutateAsync({ ...input, What_Id: { module: PROJECTS, id: project.id } });
    }
    refresh();
  };

  const input = (field: FieldDefinition | undefined, error: string | undefined, busy: boolean) =>
    field ? (
      <FieldInput
        key={field.apiName}
        field={field}
        value={values[field.apiName] ?? null}
        onChange={set(field.apiName)}
        users={users}
        disabled={busy || field.readOnly}
        {...(field.picklist ? { options: field.picklist } : {})}
        {...(error ? { errorMessage: error } : {})}
      />
    ) : null;

  return (
    <ActionDialog
      title={t(task ? "projects.plan.editTask" : "projects.plan.newTask")}
      submitLabel={t("common.actions.save")}
      fields={[...PLAIN, TASK_MILESTONE, TASK_DEPENDS, "Description"]}
      onSubmit={save}
      onClose={onClose}
    >
      {(errors, busy) => (
        <>
          {PLAIN.map((name) => input(fields.get(name), errors[name], busy))}
          {fields.has(TASK_MILESTONE) ? (
            <RecordChoice
              label={fields.get(TASK_MILESTONE)?.label ?? ""}
              value={(values[TASK_MILESTONE] as string | null) ?? null}
              options={[
                { value: null, label: t("projects.plan.noMilestone") },
                ...milestones.map(({ id, fields: own }) => ({
                  value: id,
                  label: String(own.Milestone_Name ?? id),
                })),
              ]}
              onChange={set(TASK_MILESTONE)}
              disabled={busy}
              {...(errors[TASK_MILESTONE] ? { errorMessage: errors[TASK_MILESTONE] } : {})}
            />
          ) : null}
          {fields.has(TASK_DEPENDS) ? (
            <MultiSelect
              label={t("projects.plan.dependsOn")}
              showLabel
              placeholder={t("projects.plan.dependsOnNone")}
              options={tasks
                .filter(({ id }) => id !== task?.id)
                .map(({ id, subject }) => ({ id, label: subject }))}
              value={(values[TASK_DEPENDS] as string[] | null) ?? []}
              onChange={set(TASK_DEPENDS)}
              disabled={busy}
              {...(errors[TASK_DEPENDS] ? { errorMessage: errors[TASK_DEPENDS] } : {})}
            />
          ) : null}
          {input(fields.get("Description"), errors.Description, busy)}
        </>
      )}
    </ActionDialog>
  );
}
