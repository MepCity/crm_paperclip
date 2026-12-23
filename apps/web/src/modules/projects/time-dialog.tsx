"use client";

import { zonedDay } from "@crm/core/format";
import type { FieldValue, RecordData } from "@crm/core/records";
import { TIME_LOGS } from "@crm/core/records/projects";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { Checkbox } from "@/components/ui/checkbox";
import { NumberField } from "@/components/ui/number-field";
import { RecordChoice } from "@/components/ui/record-choice";
import { useUiTranslations } from "@/i18n/client-provider";
import { useCreateRecord, useUpdateRecord, useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { ActionDialog } from "../appointments/action-dialog";
import type { PlanTask } from "./plan-model";
import { useCheck, useFields, type useProjectRights, useRefreshProject } from "./use-plan";

const linked = (value: FieldValue | undefined) =>
  value && typeof value === "object" && "id" in value ? String(value.id) : null;

/** Time somebody spent on a task. Only who may change the project enters it for other people. */
export function TimeDialog({
  project,
  tasks,
  taskId,
  log,
  rights,
  onClose,
}: {
  project: RecordData;
  tasks: readonly PlanTask[];
  taskId?: string;
  log?: RecordData;
  rights: ReturnType<typeof useProjectRights>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = useUserNames();
  const users = useUsers().data ?? [];
  const fields = useFields(TIME_LOGS);
  const check = useCheck(fields);
  const create = useCreateRecord(TIME_LOGS);
  const update = useUpdateRecord(TIME_LOGS);
  const refresh = useRefreshProject(project.id);
  const stored = Number(log?.fields.Minutes ?? 0);
  const [task, setTask] = useState(log ? linked(log.fields.Task) : (taskId ?? null));
  const [member, setMember] = useState<string | null>(
    log ? String(log.fields.Member) : rights.userId,
  );
  const [day, setDay] = useState<FieldValue>(
    log?.fields.Log_Date ?? zonedDay(Date.now(), format.timeZone),
  );
  const [hours, setHours] = useState(Math.floor(stored / 60));
  const [minutes, setMinutes] = useState(stored % 60);
  const [billable, setBillable] = useState(log ? log.fields.Billable === true : true);
  const [note, setNote] = useState<FieldValue>(log?.fields.Note ?? null);
  const label = (name: string) => fields.get(name)?.label ?? "";
  const dateField = fields.get("Log_Date");
  const noteField = fields.get("Note");
  return (
    <ActionDialog
      title={t(log ? "projects.time.edit" : "projects.time.new")}
      submitLabel={t("common.actions.save")}
      fields={["Task", "Member", "Log_Date", "Minutes", "Note"]}
      onSubmit={async () => {
        check(["Log_Date", "Note"], { Log_Date: day, Note: note });
        const input = {
          Member: member,
          Log_Date: day,
          Minutes: (hours || 0) * 60 + (minutes || 0),
          Billable: billable,
          Note: note,
          Task: task ? { module: "Tasks", id: task } : null,
        };
        if (log) await update.mutateAsync({ id: log.id, input });
        else await create.mutateAsync(input);
        refresh();
      }}
      onClose={onClose}
    >
      {(errors, busy) => (
        <>
          <RecordChoice
            label={label("Task")}
            value={task}
            options={tasks.map(({ id, subject }) => ({ value: id, label: subject }))}
            onChange={setTask}
            disabled={busy}
            searchable
            {...(errors.Task ? { errorMessage: errors.Task } : {})}
          />
          <RecordChoice
            label={label("Member")}
            value={member}
            options={
              rights.editor
                ? users.map(({ userId, name }) => ({ value: userId, label: name }))
                : [{ value: member, label: names[member ?? ""] ?? "" }]
            }
            onChange={setMember}
            disabled={busy || !rights.editor}
            {...(errors.Member ? { errorMessage: errors.Member } : {})}
          />
          {dateField ? (
            <FieldInput
              field={dateField}
              value={day}
              onChange={setDay}
              disabled={busy}
              {...(errors.Log_Date ? { errorMessage: errors.Log_Date } : {})}
            />
          ) : null}
          <div className="flex gap-4">
            <NumberField
              label={t("projects.time.hours")}
              value={hours}
              onChange={setHours}
              minValue={0}
              maxValue={24}
              isDisabled={busy}
            />
            <NumberField
              label={t("projects.time.minutes")}
              value={minutes}
              onChange={setMinutes}
              minValue={0}
              maxValue={59}
              isDisabled={busy}
            />
          </div>
          {errors.Minutes ? (
            <p role="alert" className="text-md text-danger">
              {errors.Minutes}
            </p>
          ) : null}
          <Checkbox
            label={label("Billable")}
            isSelected={billable}
            onChange={setBillable}
            isDisabled={busy}
          />
          {noteField ? (
            <FieldInput
              field={noteField}
              value={note}
              onChange={setNote}
              disabled={busy}
              {...(errors.Note ? { errorMessage: errors.Note } : {})}
            />
          ) : null}
        </>
      )}
    </ActionDialog>
  );
}
