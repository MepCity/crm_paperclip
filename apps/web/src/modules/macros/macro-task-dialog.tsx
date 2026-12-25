"use client";

import { REMINDER_ACTIONS } from "@crm/core/activity-automation/values";
import type { MacroAction } from "@crm/core/macros/model";
import { useState } from "react";
import { NotifyTaskAssignee } from "@/components/records/form/notify-task-assignee";
import { ReminderMailHint } from "@/components/records/form/reminder-mail-hint";
import { TimeInput } from "@/components/records/form/time-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, WholeNumber } from "@/modules/automation-rules/controls";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { MacroChoices } from "./port";

export type MacroTask = Extract<MacroAction, { kind: "create_task" }>;
const DAYS_BEFORE = [0, 1, 2, 3, 7, 14];

/** The pick list entries of a task field. */
const entries = (choices: Pick<MacroChoices, "taskFields">, name: string) =>
  choices.taskFields.find(({ apiName }) => apiName === name)?.picklist ?? [];

/** What the window starts with: due in two days, in progress, for the owner of the record. */
function newTask(choices: Pick<MacroChoices, "taskFields">): MacroTask {
  const stored = (name: string, value: string) =>
    entries(choices, name).some(({ storedValue }) => storedValue === value) ? value : null;
  return {
    kind: "create_task",
    subject: "",
    dueInDays: 2,
    dueUnit: "days",
    priority: stored("Priority", "Normal"),
    status: stored("Status", "In Progress"),
    ownerId: null,
    description: "",
  };
}

/** The settings of one task of a macro. */
export function MacroTaskDialog({
  task,
  choices,
  onSave,
  onClose,
}: {
  /** Without it a new one is made. */
  task?: MacroTask;
  choices: Pick<MacroChoices, "taskFields" | "users">;
  onSave: (task: MacroTask) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [draft, setDraft] = useState<MacroTask>(() => task ?? newTask(choices));
  const [problems, setProblems] = useState<readonly string[]>([]);
  const change = (next: Partial<MacroTask>) => setDraft((now) => ({ ...now, ...next }));
  const { remind } = draft;
  const options = (name: "Priority" | "Status", value: string | null) => [
    ...(value ? [] : [{ id: "", label: t("macros.form.none") }]),
    ...entries(choices, name).map((option) => ({
      id: option.storedValue,
      label: display.getPicklistOptionLabel("Tasks", name, option),
    })),
  ];
  function save() {
    const amount = draft.dueInDays;
    const found = [
      !draft.subject.trim() && t("macros.form.needsSubject"),
      amount !== null && !(Math.abs(amount) <= 365) && t("macros.form.dueInvalid"),
      amount === null && remind && t("macros.task.needsDue"),
    ].filter((problem) => typeof problem === "string");
    setProblems(found);
    if (!found.length) onSave({ ...draft, subject: draft.subject.trim() });
  }
  return (
    <DialogFrame
      title={t(task ? "macros.task.editTitle" : "macros.task.createTitle")}
      onClose={onClose}
    >
      <div className="space-y-4 overflow-y-auto p-1">
        <TextField
          label={t("macros.task.subject")}
          isRequired
          autoFocus
          maxLength={255}
          value={draft.subject}
          onChange={(subject) => change({ subject })}
        />
        <fieldset className="text-sm text-text-muted">
          <legend className="mb-1">{t("macros.task.dueDate")}</legend>
          <div className="flex flex-wrap items-center gap-2">
            <WholeNumber
              label={t("macros.task.dueAmount")}
              hideLabel
              value={draft.dueInDays}
              onChange={(dueInDays) => change({ dueInDays })}
            />
            <Choice
              label={t("macros.task.dueUnit")}
              hideLabel
              value={draft.dueUnit ?? "days"}
              options={[
                { id: "days", label: t("macros.task.days") },
                { id: "months", label: t("macros.task.months") },
              ]}
              onChange={(dueUnit) => change({ dueUnit })}
            />
            <span>{t("macros.task.afterRun")}</span>
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice
            label={t("macros.task.status")}
            value={draft.status ?? ""}
            options={options("Status", draft.status)}
            onChange={(status) => change({ status: status || null })}
          />
          <Choice
            label={t("macros.task.priority")}
            value={draft.priority ?? ""}
            options={options("Priority", draft.priority)}
            onChange={(priority) => change({ priority: priority || null })}
          />
        </div>
        <Choice
          label={t("macros.task.assignTo")}
          value={draft.ownerId ?? ""}
          options={[
            { id: "", label: t("macros.task.recordOwner") },
            ...choices.users.map(({ id, name }) => ({ id, label: name })),
            ...(draft.ownerId && !choices.users.some(({ id }) => id === draft.ownerId)
              ? [{ id: draft.ownerId, label: t("automation.unknown") }]
              : []),
          ]}
          onChange={(ownerId) => change({ ownerId: ownerId || null })}
        />
        <NotifyTaskAssignee
          selected={draft.notifyAssignee === true}
          onChange={(notifyAssignee) => change({ notifyAssignee })}
        />
        <Checkbox
          label={t("macros.task.reminder")}
          isSelected={remind !== undefined}
          onChange={(on) =>
            change({ remind: on ? { daysBefore: 0, time: "00:00", by: "EMAIL" } : undefined })
          }
        />
        {remind ? (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Choice
                label={t("macros.task.remindOn")}
                value={String(remind.daysBefore)}
                options={[...new Set([...DAYS_BEFORE, remind.daysBefore])]
                  .sort((a, b) => a - b)
                  .map((count) => ({
                    id: String(count),
                    label: count
                      ? t("records.reminder.daysBeforeDue", { count })
                      : t("macros.task.sameDay"),
                  }))}
                onChange={(days) => change({ remind: { ...remind, daysBefore: Number(days) } })}
              />
              <TimeInput
                id="macro-task-reminder-time"
                label={t("macros.task.time")}
                value={remind.time}
                onChange={(time) => change({ remind: { ...remind, time } })}
              />
              <Choice
                label={t("macros.task.alertMode")}
                value={remind.by}
                options={REMINDER_ACTIONS.map((id) => ({
                  id,
                  label: t(`records.reminder.actions.${id}`),
                }))}
                onChange={(by) => change({ remind: { ...remind, by } })}
              />
            </div>
            {remind.by === "POPUP" ? null : <ReminderMailHint task />}
          </>
        ) : null}
        <TextArea
          label={t("macros.task.description")}
          rows={2}
          maxLength={4000}
          value={draft.description}
          onChange={(description) => change({ description })}
        />
        <p className="text-sm text-text-muted">
          {t("automation.mergeHint", { example: "$" + "{Last_Name}" })}
        </p>
      </div>
      {problems.length ? (
        <ul role="alert" className="shrink-0 list-disc pl-5 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button onPress={save}>{t(task ? "common.actions.save" : "macros.task.add")}</Button>
      </div>
    </DialogFrame>
  );
}
