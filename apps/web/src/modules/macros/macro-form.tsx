"use client";

import { ValidationError } from "@crm/core/errors";
import {
  MACRO_LIMITS,
  type MacroAction,
  type MacroInput,
  type MacroRecordAction,
  type MacroShare,
  type MacroVisibility,
} from "@crm/core/macros/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { ActionFields } from "@/modules/automation-rules/action-editor";
import { Choice } from "@/modules/automation-rules/controls";
import { newAction, newKey } from "@/modules/automation-rules/draft";
import { PeoplePicker } from "@/modules/automation-rules/people-picker";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type { MacroChoices, MacroDetail, MacroPort } from "./port";

interface Draft {
  key: string;
  action: MacroRecordAction;
}
const MERGE_EXAMPLE = { example: "$" + "{Last_Name}" };
const RECORD_KINDS = ["field_update", "create_task"] as const;

/** Name, up to one e-mail, three field updates and three tasks, and who else may run them. */
export function MacroForm({
  port,
  module,
  macro,
  messageOf,
  onCancel,
  onSaved,
}: {
  port: MacroPort;
  module: string;
  /** Without it a new one is made. */
  macro?: MacroDetail;
  messageOf: (failure: unknown) => string;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useUiTranslations();
  const before: readonly MacroAction[] = macro?.input?.actions ?? [];
  const mail = before.find((action) => action.kind === "email");
  const [choices, setChoices] = useState<MacroChoices | null>(null);
  const [name, setName] = useState(macro?.name ?? "");
  const [description, setDescription] = useState(macro?.description ?? "");
  const [templateId, setTemplateId] = useState(mail?.kind === "email" ? mail.templateId : "");
  const [drafts, setDrafts] = useState<readonly Draft[]>(() =>
    before.flatMap((action) => (action.kind === "email" ? [] : [{ key: newKey(), action }])),
  );
  const [visibility, setVisibility] = useState<MacroVisibility>(
    macro?.input?.visibility ?? "private",
  );
  const [shares, setShares] = useState<readonly MacroShare[]>(
    (macro?.input?.shares ?? []).map(({ type, id }) => ({ type, id })),
  );
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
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

  /** In the order the server stores them, so that it names an action by the same number. */
  const actions: MacroAction[] = [
    ...(templateId ? [{ kind: "email" as const, templateId }] : []),
    ...RECORD_KINDS.flatMap((kind) =>
      drafts.flatMap(({ action }) => (action.kind === kind ? [action] : [])),
    ),
  ];
  async function save() {
    const found = [
      !name.trim() && t("macros.form.needsName"),
      !actions.length && t("macros.form.needsAction"),
      actions.some((action) => action.kind === "field_update" && !action.field) &&
        t("macros.form.needsField"),
      new Set(actions.flatMap((a) => (a.kind === "field_update" ? [a.field] : []))).size <
        actions.filter(({ kind }) => kind === "field_update").length && t("macros.form.sameField"),
      actions.some((action) => action.kind === "create_task" && !action.subject.trim()) &&
        t("macros.form.needsSubject"),
      actions.some(
        (action) => action.kind === "create_task" && Number.isNaN(action.dueInDays ?? 0),
      ) && t("macros.form.dueInvalid"),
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
      if (macro) await port.update(macro.id, input);
      onSaved(macro ? macro.id : (await port.create(input)).id);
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
  const change = (key: string, action: MacroRecordAction) =>
    setDrafts(drafts.map((draft) => (draft.key === key ? { key, action } : draft)));

  const editor: EditorChoices | null = choices && {
    module: module as EditorChoices["module"],
    fields: choices.fields,
    users: choices.users,
    roles: choices.roles,
    groups: choices.groups,
    assignmentRules: [],
    emailTemplates: choices.emailTemplates,
    taskFields: choices.taskFields,
  };
  return (
    <>
      <div className="space-y-6 overflow-y-auto p-1">
        {!choices && !problems.length ? <Spinner /> : null}
        {editor && choices ? (
          <>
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
            {choices.hasEmail ? (
              <section aria-label={t("macros.kinds.email")} className="space-y-2">
                <h3 className="font-semibold text-text-strong">{t("macros.kinds.email")}</h3>
                <Choice
                  label={t("macros.form.template")}
                  value={templateId}
                  options={[
                    { id: "", label: t("macros.form.noEmail") },
                    ...choices.emailTemplates.map(({ id, name }) => ({ id, label: name })),
                    ...(templateId && !choices.emailTemplates.some(({ id }) => id === templateId)
                      ? [{ id: templateId, label: t("macros.steps.emailGone") }]
                      : []),
                  ]}
                  onChange={setTemplateId}
                />
                <p className="text-sm text-text-muted">{t("macros.form.emailHint")}</p>
              </section>
            ) : null}
            {RECORD_KINDS.map((kind) => {
              const own = drafts.filter(({ action }) => action.kind === kind);
              return (
                <section key={kind} aria-label={t(`macros.kinds.${kind}`)} className="space-y-3">
                  <h3 className="font-semibold text-text-strong">{t(`macros.kinds.${kind}`)}</h3>
                  {own.map(({ key, action }, index) => (
                    <fieldset
                      key={key}
                      aria-label={`${t(`macros.kinds.${kind}`)} ${index + 1}`}
                      className="flex flex-wrap items-start gap-4 rounded-md border border-border p-4"
                    >
                      <ActionFields
                        action={action}
                        choices={editor}
                        dueLabel={t("macros.form.dueIn")}
                        onChange={(next) => {
                          if (next.kind === "field_update" || next.kind === "create_task")
                            change(key, next);
                        }}
                      />
                      <Button
                        variant="ghost"
                        aria-label={t("macros.form.remove", {
                          name: `${t(`macros.kinds.${kind}`)} ${index + 1}`,
                        })}
                        onPress={() => setDrafts(drafts.filter((draft) => draft.key !== key))}
                      >
                        {t("criteria.remove")}
                      </Button>
                    </fieldset>
                  ))}
                  {kind === "create_task" && own.length ? (
                    <p className="text-sm text-text-muted">
                      {t("automation.mergeHint", MERGE_EXAMPLE)}
                    </p>
                  ) : null}
                  {own.length < MACRO_LIMITS[kind] ? (
                    <Button
                      variant="secondary"
                      onPress={() => {
                        const action = newAction(kind);
                        if (action.kind === "field_update" || action.kind === "create_task")
                          setDrafts([...drafts, { key: newKey(), action }]);
                      }}
                    >
                      {t(`macros.form.add.${kind}`)}
                    </Button>
                  ) : (
                    <p className="text-sm text-text-muted">{t("macros.form.full")}</p>
                  )}
                </section>
              );
            })}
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
      </div>
      {problems.length ? (
        <ul role="alert" className="shrink-0 list-disc pl-5 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" isDisabled={pending} onPress={onCancel}>
          {t("common.actions.cancel")}
        </Button>
        <Button isPending={pending} isDisabled={!choices} onPress={() => void save()}>
          {t(macro ? "common.actions.save" : "macros.form.create")}
        </Button>
      </div>
    </>
  );
}
