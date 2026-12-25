"use client";

import { ValidationError } from "@crm/core/errors";
import {
  MACRO_LIMITS,
  type MacroAction,
  type MacroInput,
  type MacroShare,
  type MacroVisibility,
} from "@crm/core/macros/model";
import type { ModuleApiName } from "@crm/core/records";
import { useCallback, useEffect, useState } from "react";
import { ValueInput } from "@/components/records/criteria/value-input";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import { newKey } from "@/modules/automation-rules/draft";
import { PeoplePicker } from "@/modules/automation-rules/people-picker";
import { MacroCard, MacroPageFrame } from "./macro-page";
import { TaskTable } from "./macro-steps";
import { type MacroTask, MacroTaskDialog } from "./macro-task-dialog";
import { MacroTemplateDialog } from "./macro-template-dialog";
import type { MacroChoices, MacroDetail, MacroPort } from "./port";

type FieldUpdate = Extract<MacroAction, { kind: "field_update" }>;
interface Draft<A> {
  key: string;
  action: A;
}
const drafts = <K extends "field_update" | "create_task">(
  actions: readonly MacroAction[],
  kind: K,
): Draft<Extract<MacroAction, { kind: K }>>[] =>
  actions.flatMap((action) =>
    action.kind === kind
      ? [{ key: newKey(), action: action as Extract<MacroAction, { kind: K }> }]
      : [],
  );
const noField = (): Draft<FieldUpdate> => ({
  key: newKey(),
  action: { kind: "field_update", field: "", value: null },
});

/** The page of a new or changed macro: name, up to one e-mail, three fields and three tasks. */
export function MacroForm({
  orgSlug,
  port,
  module,
  macro,
  messageOf,
  onCancel,
  onSaved,
}: {
  orgSlug: string;
  port: MacroPort;
  module: ModuleApiName;
  /** Without it a new one is made. */
  macro?: MacroDetail;
  messageOf: (failure: unknown) => string;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const before: readonly MacroAction[] = macro?.input?.actions ?? [];
  const mail = before.find((action) => action.kind === "email");
  const [choices, setChoices] = useState<MacroChoices | null>(null);
  const [name, setName] = useState(macro?.name ?? "");
  const [description, setDescription] = useState(macro?.description ?? "");
  const [templateId, setTemplateId] = useState(mail?.kind === "email" ? mail.templateId : "");
  // One empty row stands ready; a row without a field is not part of the macro.
  const [updates, setUpdates] = useState<readonly Draft<FieldUpdate>[]>(() => {
    const own = drafts(before, "field_update");
    return own.length ? own : [noField()];
  });
  const [tasks, setTasks] = useState<readonly Draft<MacroTask>[]>(() =>
    drafts(before, "create_task"),
  );
  const [visibility, setVisibility] = useState<MacroVisibility>(
    macro?.input?.visibility ?? "private",
  );
  const [shares, setShares] = useState<readonly MacroShare[]>(
    (macro?.input?.shares ?? []).map(({ type, id }) => ({ type, id })),
  );
  const [changed] = useChanged([name, description, templateId, updates, tasks, visibility, shares]);
  const unsaved = useUnsavedChanges(changed);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
  /** The key of the task in the window; "new" makes one. */
  const [taskOpen, setTaskOpen] = useState<string | null>(null);
  const [isChoosing, setIsChoosing] = useState(false);
  const load = useCallback(() => port.choices().then(setChoices), [port]);
  useEffect(() => {
    let live = true;
    port.choices().then(
      (found) => live && setChoices(found),
      (failure) => live && setProblems([messageOf(failure)]),
    );
    return () => {
      live = false;
    };
  }, [port, messageOf]);
  // A template made in the other tab is there when the person comes back.
  useEffect(() => {
    if (!isChoosing) return;
    const again = () => void load().catch(() => {});
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [isChoosing, load]);

  /** In the order the server stores them, so that it names an action by the same number. */
  const actions: MacroAction[] = [
    ...(templateId ? [{ kind: "email" as const, templateId }] : []),
    ...updates.flatMap(({ action }) => (action.field ? [action] : [])),
    ...tasks.map(({ action }) => action),
  ];
  async function save() {
    const fields = updates.flatMap(({ action }) => (action.field ? [action.field] : []));
    const found = [
      !name.trim() && t("macros.form.needsName"),
      !actions.length && t("macros.form.needsAction"),
      new Set(fields).size < fields.length && t("macros.form.sameField"),
      visibility === "shared" && !shares.length && t("macros.form.needsPeople"),
    ].filter((problem) => problem !== false);
    setProblems(found);
    if (found.length || pending) return;
    setPending(true);
    const input: MacroInput = {
      name: name.trim(),
      description,
      actions,
      visibility,
      shares: visibility === "shared" ? [...shares] : [],
    };
    try {
      const id = macro?.id ?? (await port.create(input)).id;
      if (macro) await port.update(id, input);
      await unsaved.settle();
      onSaved(id);
    } catch (failure) {
      const fields = failure instanceof ValidationError ? failure.fieldErrors : {};
      const said = Object.entries(fields).flatMap(([at, messages]) => {
        const kind = actions[Number(/^actions\.(\d+)/.exec(at)?.[1] ?? -1)]?.kind;
        return messages.map((message) =>
          kind ? `${t(`macros.kinds.${kind}`)}: ${message}` : message,
        );
      });
      setProblems(said.length ? said : [messageOf(failure)]);
      setPending(false);
    }
  }
  const change = (key: string, action: FieldUpdate) =>
    setUpdates(updates.map((draft) => (draft.key === key ? { key, action } : draft)));
  const templateName =
    choices?.emailTemplates.find(({ id }) => id === templateId)?.name ??
    t("macros.steps.emailGone");
  const editing = tasks.find(({ key }) => key === taskOpen);
  return (
    <MacroPageFrame
      title={t(macro ? "macros.form.editTitle" : "macros.form.createTitle")}
      actions={
        <>
          <Button variant="secondary" isDisabled={pending} onPress={() => leaveOpenForms(onCancel)}>
            {t("common.actions.cancel")}
          </Button>
          <Button isPending={pending} isDisabled={!choices} onPress={() => void save()}>
            {t(macro ? "common.actions.save" : "macros.form.create")}
          </Button>
        </>
      }
    >
      {problems.length ? (
        <ul role="alert" className="list-disc pl-5 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {!choices && !problems.length ? <Spinner /> : null}
      {choices ? (
        <>
          <div className="max-w-xl space-y-4">
            <TextField
              label={t("macros.form.name")}
              isRequired
              autoFocus
              maxLength={120}
              value={name}
              onChange={setName}
            />
            <TextArea
              label={t("macros.form.description")}
              maxLength={1000}
              rows={2}
              value={description}
              onChange={setDescription}
            />
          </div>
          <h2 className="text-lg font-semibold text-text-strong">{t("macros.form.actions")}</h2>
          {choices.hasEmail ? (
            <MacroCard
              title={t("macros.kinds.email")}
              action={
                <Button variant="ghost" onPress={() => setIsChoosing(true)}>
                  {t(templateId ? "macros.form.changeTemplate" : "macros.form.chooseTemplate")}
                </Button>
              }
            >
              {templateId ? (
                <div className="flex items-center gap-2">
                  <span className="min-w-0 truncate">{templateName}</span>
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={t("macros.form.removeTemplate")}
                    onPress={() => setTemplateId("")}
                  >
                    <Icons.close aria-hidden className="size-4" />
                  </Button>
                </div>
              ) : null}
              <p className="text-sm text-text-muted">{t("macros.form.emailHint")}</p>
            </MacroCard>
          ) : null}
          <MacroCard title={t("macros.kinds.field_update")}>
            <table className="w-full text-left">
              <thead>
                <tr className="text-sm text-text-muted">
                  <th className="w-72 pb-2 font-semibold">{t("macros.form.field")}</th>
                  <th className="pb-2 font-semibold">{t("macros.form.newValue")}</th>
                  <th className="w-24" />
                </tr>
              </thead>
              <tbody>
                {updates.map(({ key, action }, index) => {
                  const count = index + 1;
                  const field = choices.fields.find(({ apiName }) => apiName === action.field);
                  const isLast = count === updates.length;
                  return (
                    <tr key={key} className="align-top">
                      <td className="py-1 pr-4">
                        <Choice
                          hideLabel
                          label={t("macros.form.fieldNumber", { count })}
                          value={action.field}
                          options={[
                            { id: "", label: t("macros.form.none") },
                            ...choices.fields.map((option) => ({
                              id: option.apiName,
                              label: display.getFieldLabel(module, option),
                            })),
                            ...(action.field && !field
                              ? [{ id: action.field, label: t("macros.steps.hiddenField") }]
                              : []),
                          ]}
                          onChange={(name) => change(key, { ...action, field: name, value: null })}
                        />
                      </td>
                      <td className="py-1 pr-4">
                        {field ? (
                          <ValueInput
                            module={module}
                            field={field}
                            label={t("macros.form.valueNumber", { count })}
                            value={action.value}
                            users={choices.users}
                            onChange={(value) =>
                              change(key, { ...action, value: value as FieldUpdate["value"] })
                            }
                          />
                        ) : null}
                      </td>
                      <td className="py-1">
                        <div className="flex justify-end gap-1">
                          {updates.length > 1 || action.field ? (
                            <Button
                              variant="ghost"
                              size="actions"
                              aria-label={t("macros.form.removeField", { count })}
                              onPress={() => {
                                const left = updates.filter((draft) => draft.key !== key);
                                setUpdates(left.length ? left : [noField()]);
                              }}
                            >
                              <Icons.minus aria-hidden className="size-4" />
                            </Button>
                          ) : null}
                          {isLast && updates.length < MACRO_LIMITS.field_update ? (
                            <Button
                              variant="ghost"
                              size="actions"
                              aria-label={t("macros.form.addField")}
                              onPress={() => setUpdates([...updates, noField()])}
                            >
                              <Icons.plus aria-hidden className="size-4" />
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </MacroCard>
          <MacroCard
            title={t("macros.kinds.create_task")}
            action={
              tasks.length < MACRO_LIMITS.create_task ? (
                <Button variant="ghost" onPress={() => setTaskOpen("new")}>
                  {t("macros.form.configure")}
                </Button>
              ) : null
            }
          >
            {tasks.length ? (
              <TaskTable
                rows={tasks.map(({ key, action }) => ({
                  key,
                  subject: action.subject,
                  dueInDays: action.dueInDays,
                  dueUnit: action.dueUnit ?? "days",
                  priority:
                    choices.taskFields.find(({ apiName }) => apiName === "Priority") ?? null,
                  priorityValue: action.priority,
                  menu: (
                    <MenuTrigger>
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={t("macros.form.taskActions", { subject: action.subject })}
                      >
                        <Icons.ellipsis aria-hidden className="h-4 w-4" />
                      </Button>
                      <Menu aria-label={t("macros.form.taskActions", { subject: action.subject })}>
                        <MenuItem id="edit" onAction={() => setTaskOpen(key)}>
                          {t("macros.list.edit")}
                        </MenuItem>
                        <MenuItem
                          id="delete"
                          onAction={() => setTasks(tasks.filter((draft) => draft.key !== key))}
                        >
                          {t("macros.list.delete")}
                        </MenuItem>
                      </Menu>
                    </MenuTrigger>
                  ),
                }))}
              />
            ) : null}
          </MacroCard>
          <section className="space-y-3">
            <Checkbox
              label={t("macros.form.share")}
              isSelected={visibility !== "private"}
              onChange={(on) => setVisibility(on ? "public" : "private")}
            />
            {visibility !== "private" ? (
              <>
                <RadioGroup
                  label={t("macros.form.shareWith")}
                  value={visibility}
                  onChange={(value) => setVisibility(value === "shared" ? "shared" : "public")}
                  options={[
                    { value: "public", label: t("macros.form.everybody") },
                    { value: "shared", label: t("macros.form.chosen") },
                  ]}
                />
                {visibility === "shared" ? (
                  <PeoplePicker
                    label={t("macros.form.people")}
                    choices={choices}
                    value={shares.map(({ type, id }) => ({ kind: type, id }))}
                    onChange={(people) =>
                      setShares(people.map(({ kind, id }) => ({ type: kind, id })))
                    }
                  />
                ) : null}
                <p className="text-sm text-text-muted">{t("macros.form.shareHint")}</p>
              </>
            ) : null}
          </section>
        </>
      ) : null}
      {choices && taskOpen ? (
        <MacroTaskDialog
          task={editing?.action}
          choices={choices}
          onClose={() => setTaskOpen(null)}
          onSave={(action) => {
            setTasks(
              editing
                ? tasks.map((draft) =>
                    draft.key === editing.key ? { key: draft.key, action } : draft,
                  )
                : [...tasks, { key: newKey(), action }],
            );
            setTaskOpen(null);
          }}
        />
      ) : null}
      {choices && isChoosing ? (
        <MacroTemplateDialog
          orgSlug={orgSlug}
          choices={choices}
          onClose={() => setIsChoosing(false)}
          onSelect={(id) => {
            setTemplateId(id);
            setIsChoosing(false);
          }}
        />
      ) : null}
      {unsaved.dialog}
    </MacroPageFrame>
  );
}
