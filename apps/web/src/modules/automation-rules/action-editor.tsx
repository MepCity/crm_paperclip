"use client";

import {
  type ActionItem,
  isRuleWritable,
  type RuleAction,
  TASK_DUE_DAYS_MAX,
  TASK_DUE_DAYS_MIN,
  taskDueDaysSchema,
  taskParentField,
} from "@crm/core/automation/model";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ValueInput } from "@/components/records/criteria/value-input";
import { NotifyTaskAssignee } from "@/components/records/form/notify-task-assignee";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { tabOf } from "@/modules/automation-actions/tabs";
import { Choice, controlClass, Labeled, WholeNumber } from "./controls";
import { type ActionDraft, newAction, newKey } from "./draft";
import { FunctionFields } from "./function-fields";
import { PeoplePicker } from "./people-picker";
import type { EditorChoices } from "./types";

const KINDS = [
  "field_update",
  "create_task",
  "add_tags",
  "assign_owner",
  "notification",
  "email",
  "webhook",
  "function",
  "circuit",
] as const;
const AFTER_DELETE: readonly string[] = ["create_task", "notification", "email", "webhook"];
const MERGE_EXAMPLE = { example: "$" + "{Last_Name}" };

/** Tags as typed; the rule keeps the separate names. */
function TagsInput({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (tags: string[]) => void;
}) {
  const t = useUiTranslations();
  const [text, setText] = useState(value.join(", "));
  return (
    <Labeled label={t("automation.tags")}>
      <input
        className={controlClass}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange(
            event.target.value
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
          );
        }}
      />
    </Labeled>
  );
}

/** Name and value of what a webhook sends besides the record. */
function ParametersInput({
  value,
  onChange,
}: {
  value: readonly { name: string; value: string }[];
  onChange: (value: { name: string; value: string }[]) => void;
}) {
  const t = useUiTranslations();
  const change = (at: number, patch: Partial<{ name: string; value: string }>) =>
    onChange(value.map((item, index) => (index === at ? { ...item, ...patch } : item)));
  return (
    <fieldset className="basis-full space-y-2 text-sm text-text-muted">
      <legend>{t("automation.parameters")}</legend>
      {value.map((item, index) => {
        const count = index + 1;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id and hold no state
          <div key={index} className="flex flex-wrap gap-2">
            <input
              aria-label={t("automation.parameterName", { count })}
              className={controlClass}
              maxLength={100}
              value={item.name}
              onChange={(event) => change(index, { name: event.target.value })}
            />
            <input
              aria-label={t("automation.parameterValue", { count })}
              className={`${controlClass} w-72`}
              maxLength={1000}
              value={item.value}
              onChange={(event) => change(index, { value: event.target.value })}
            />
            <Button
              variant="ghost"
              aria-label={t("automation.removeParameter", { count })}
              onPress={() => onChange(value.filter((_, at) => at !== index))}
            >
              {t("criteria.remove")}
            </Button>
          </div>
        );
      })}
      <Button
        variant="ghost"
        isDisabled={value.length >= 20}
        onPress={() => onChange([...value, { name: "", value: "" }])}
      >
        {t("automation.addParameter")}
      </Button>
    </fieldset>
  );
}

export function ActionFields({
  action,
  choices,
  onChange,
  full = false,
  dueLabel,
}: {
  /** What the days until a task is due count from, where that is not a rule. */
  dueLabel?: string;
  /** The page of saved actions also offers what a rule's own webhook goes without. */
  full?: boolean;
  action: RuleAction;
  choices: EditorChoices;
  onChange: (action: RuleAction) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { module, fields, users } = choices;
  const none = { id: "", label: t("automation.none") };
  switch (action.kind) {
    case "field_update": {
      const writable = fields.filter(isRuleWritable);
      const field = writable.find(({ apiName }) => apiName === action.field);
      return (
        <>
          <Choice
            label={t("automation.field")}
            value={action.field}
            options={[
              { id: "", label: t("criteria.selectField") },
              ...writable.map((option) => ({
                id: option.apiName,
                label: display.getFieldLabel(module, option),
              })),
            ]}
            onChange={(name) => onChange({ ...action, field: name, value: null })}
          />
          {field && (
            <div className="flex flex-col gap-1 text-sm text-text-muted">
              <span>{t("automation.value")}</span>
              <ValueInput
                module={module}
                field={field}
                label={t("automation.value")}
                value={action.value}
                users={users}
                onChange={(value) => onChange({ ...action, value: value as typeof action.value })}
              />
            </div>
          )}
        </>
      );
    }
    case "create_task": {
      const picklist = (name: string) =>
        choices.taskFields
          .find(({ apiName }) => apiName === name)
          ?.picklist?.map((option) => ({
            id: option.storedValue,
            label: display.getPicklistOptionLabel("Tasks", name, option),
          })) ?? [];
      return (
        <>
          <Labeled label={t("automation.subject")}>
            <input
              className={`${controlClass} w-72`}
              maxLength={255}
              value={action.subject}
              onChange={(event) => onChange({ ...action, subject: event.target.value })}
            />
          </Labeled>
          <WholeNumber
            label={dueLabel ?? t("automation.dueIn")}
            value={action.dueInDays}
            min={TASK_DUE_DAYS_MIN}
            max={TASK_DUE_DAYS_MAX}
            errorMessage={
              taskDueDaysSchema.safeParse(action.dueInDays).success
                ? undefined
                : t("automation.taskDueDaysInvalid", {
                    min: TASK_DUE_DAYS_MIN,
                    max: TASK_DUE_DAYS_MAX,
                  })
            }
            onChange={(dueInDays) => onChange({ ...action, dueInDays })}
          />
          <Choice
            label={t("automation.dueUnit")}
            value={action.dueUnit ?? "days"}
            options={(["days", "business_days"] as const).map((id) => ({
              id,
              label: t(`automation.units.${id}`),
            }))}
            onChange={(dueUnit) => onChange({ ...action, dueUnit })}
          />
          <Choice
            label={t("automation.priority")}
            value={action.priority ?? ""}
            options={[none, ...picklist("Priority")]}
            onChange={(priority) => onChange({ ...action, priority: priority || null })}
          />
          <Choice
            label={t("automation.taskStatus")}
            value={action.status ?? ""}
            options={[none, ...picklist("Status")]}
            onChange={(status) => onChange({ ...action, status: status || null })}
          />
          <Choice
            label={t("automation.taskOwner")}
            value={action.ownerId ?? ""}
            options={[
              { id: "", label: t("automation.recordOwner") },
              ...users.map(({ id, name }) => ({ id, label: name })),
            ]}
            onChange={(ownerId) => onChange({ ...action, ownerId: ownerId || null })}
          />
          <NotifyTaskAssignee
            selected={action.notifyAssignee === true}
            onChange={(notifyAssignee) => onChange({ ...action, notifyAssignee })}
          />
          <Labeled label={t("automation.description")}>
            <textarea
              className={`${controlClass} w-72`}
              rows={2}
              maxLength={4000}
              value={action.description}
              onChange={(event) => onChange({ ...action, description: event.target.value })}
            />
          </Labeled>
        </>
      );
    }
    case "add_tags":
      return <TagsInput value={action.tags} onChange={(tags) => onChange({ ...action, tags })} />;
    case "assign_owner":
      return (
        <Choice
          label={t("automation.newOwner")}
          value={action.to.id ? `${action.to.kind}:${action.to.id}` : ""}
          options={[
            { id: "", label: t("criteria.selectValue") },
            ...users.map(({ id, name }) => ({ id: `user:${id}`, label: name })),
            ...choices.assignmentRules.map(({ id, name }) => ({
              id: `rule:${id}`,
              label: t("automation.byRule", { name }),
            })),
          ]}
          onChange={(value) => {
            const [kind, id = ""] = value.split(":");
            onChange({ ...action, to: { kind: kind === "rule" ? "rule" : "user", id } });
          }}
        />
      );
    case "notification":
      return (
        <>
          <PeoplePicker
            dynamic
            label={t("automation.recipients")}
            choices={choices}
            value={action.recipients}
            onChange={(recipients) => onChange({ ...action, recipients })}
          />
          <Labeled label={t("automation.message")}>
            <input
              className={`${controlClass} w-96 max-w-full`}
              maxLength={500}
              value={action.message}
              onChange={(event) => onChange({ ...action, message: event.target.value })}
            />
          </Labeled>
        </>
      );
    case "email":
      return (
        <>
          <PeoplePicker
            dynamic
            label={t("automation.recipients")}
            choices={choices}
            value={action.recipients}
            onChange={(recipients) => onChange({ ...action, recipients })}
          />
          <Choice
            label={t("automation.emailTemplate")}
            value={action.templateId ?? ""}
            options={[
              { id: "", label: t("automation.noEmailTemplate") },
              ...choices.emailTemplates.map(({ id, name }) => ({ id, label: name })),
              ...(action.templateId &&
              !choices.emailTemplates.some(({ id }) => id === action.templateId)
                ? [{ id: action.templateId, label: t("automation.unknownEmailTemplate") }]
                : []),
            ]}
            onChange={(templateId) =>
              onChange({ ...action, templateId: templateId || undefined, subject: "", body: "" })
            }
          />
          {action.templateId ? null : (
            <>
              <Labeled label={t("automation.subject")}>
                <input
                  className={`${controlClass} w-72`}
                  maxLength={255}
                  value={action.subject}
                  onChange={(event) => onChange({ ...action, subject: event.target.value })}
                />
              </Labeled>
              <Labeled label={t("automation.body")}>
                <textarea
                  className={`${controlClass} w-96 max-w-full`}
                  rows={3}
                  maxLength={10_000}
                  value={action.body}
                  onChange={(event) => onChange({ ...action, body: event.target.value })}
                />
              </Labeled>
            </>
          )}
          <p className="basis-full text-sm text-text-muted">{t("automation.mailHint")}</p>
        </>
      );
    case "webhook":
      return (
        <>
          <Choice
            label={t("automation.method")}
            value={action.method}
            options={(["POST", "PUT", "GET", "DELETE"] as const).map((id) => ({ id, label: id }))}
            onChange={(method) => onChange({ ...action, method })}
          />
          <Labeled label={t("automation.url")}>
            <input
              type="url"
              className={`${controlClass} w-96 max-w-full`}
              maxLength={2000}
              value={action.url}
              onChange={(event) => onChange({ ...action, url: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("automation.sentFields")}>
            <select
              multiple
              size={5}
              className={controlClass}
              value={action.fields}
              onChange={(event) =>
                onChange({
                  ...action,
                  fields: [...event.target.selectedOptions].map((option) => option.value),
                })
              }
            >
              {fields.map((field) => (
                <option key={field.apiName} value={field.apiName}>
                  {display.getFieldLabel(module, field)}
                </option>
              ))}
            </select>
          </Labeled>
          {(full || action.parameters) && (
            <ParametersInput
              value={action.parameters ?? []}
              onChange={(parameters) => onChange({ ...action, parameters })}
            />
          )}
          <p className="basis-full text-sm text-text-muted">
            {t("automation.webhookDeliveryHint")}
          </p>
        </>
      );
    case "function":
      return <FunctionFields action={action} choices={choices} onChange={onChange} />;
    case "circuit":
      return (
        <Choice
          label={t("circuits.kind.circuit")}
          value={action.circuitId}
          options={[
            { id: "", label: t("circuits.chooseCircuit") },
            ...(choices.circuits ?? []).map(({ id, name }) => ({ id, label: name })),
            ...(action.circuitId && !choices.circuits?.some(({ id }) => id === action.circuitId)
              ? [{ id: action.circuitId, label: t("automation.unknown") }]
              : []),
          ]}
          onChange={(circuitId) => onChange({ ...action, circuitId })}
        />
      );
  }
}

/** A saved action in a list; it is changed on its own page, for everyone who uses it. */
function SavedAction({ id, choices }: { id: string; choices: EditorChoices }) {
  const t = useUiTranslations();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const saved = choices.savedActions?.find((candidate) => candidate.id === id);
  if (!saved) return <p className="text-sm text-danger">{t("automation.reason.action_gone")}</p>;
  return (
    <p className="text-sm text-text">
      <span className="text-text-muted">{t(`automation.kind.${saved.kind}`)}: </span>
      <Link className="underline" href={`/crm/${orgSlug}/settings/actions/${tabOf(saved.kind)}`}>
        {saved.name}
      </Link>
    </p>
  );
}

/** A list of actions; `deleting` leaves out what needs the record to exist. */
export function ActionList({
  label,
  actions,
  choices,
  deleting,
  functions = true,
  only = KINDS,
  limit,
  single = [],
  onChange,
}: {
  label: string;
  actions: readonly ActionDraft[];
  choices: EditorChoices;
  deleting: boolean;
  /** Blueprints cannot run functions or circuits of their own. */
  functions?: boolean;
  /** Offers these kinds alone. */
  only?: readonly RuleAction["kind"][];
  limit?: number;
  single?: readonly RuleAction["kind"][];
  onChange: (actions: ActionDraft[]) => void;
}) {
  const t = useUiTranslations();
  const used = actions.map(({ action }) =>
    action.kind === "saved"
      ? choices.savedActions?.find(({ id }) => id === action.actionId)?.kind
      : action.kind,
  );
  const kinds = KINDS.filter(
    (kind) =>
      only.includes(kind) &&
      (!single.includes(kind) || !used.includes(kind)) &&
      (!deleting || AFTER_DELETE.includes(kind)) &&
      (kind !== "function" || (functions && choices.functions !== undefined)) &&
      (kind !== "circuit" || (functions && choices.circuits !== undefined)) &&
      (kind !== "create_task" || taskParentField(choices.module) !== undefined),
  );
  const saved = (choices.savedActions ?? []).filter(({ kind }) =>
    (kinds as readonly string[]).includes(kind),
  );
  return (
    <section aria-label={label} className="space-y-3">
      <h4 className="text-md font-semibold text-text">{label}</h4>
      {actions.map(({ key, action }, index) => {
        const count = index + 1;
        return (
          <fieldset
            key={key}
            aria-label={t("automation.actionNumber", { count })}
            className="space-y-3 rounded-md border border-border p-4"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-text">
                {count}. {t(`automation.kind.${action.kind}`)}
              </span>
              <Button
                variant="ghost"
                aria-label={t("automation.removeAction", { count })}
                onPress={() => onChange(actions.filter((other) => other.key !== key))}
              >
                {t("criteria.remove")}
              </Button>
            </div>
            <div className="flex flex-wrap items-start gap-4">
              {action.kind === "saved" ? (
                <SavedAction id={action.actionId} choices={choices} />
              ) : (
                <ActionFields
                  action={action}
                  choices={choices}
                  onChange={(next) =>
                    onChange(
                      actions.map((other) => (other.key === key ? { key, action: next } : other)),
                    )
                  }
                />
              )}
            </div>
            {["create_task", "notification", "email"].includes(action.kind) && (
              <p className="text-sm text-text-muted">{t("automation.mergeHint", MERGE_EXAMPLE)}</p>
            )}
          </fieldset>
        );
      })}
      <select
        aria-label={`${label}: ${t("automation.addAction")}`}
        className={controlClass}
        disabled={limit !== undefined && actions.length >= limit}
        value=""
        onChange={(event) => {
          const kind = kinds.find((candidate) => candidate === event.target.value);
          const known = saved.find(({ id }) => id === event.target.value);
          const action: ActionItem | undefined = kind
            ? newAction(kind)
            : known && { kind: "saved", actionId: known.id };
          if (action) onChange([...actions, { key: newKey(), action }]);
        }}
      >
        <option value="">{t("automation.addAction")}</option>
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {t(`automation.kind.${kind}`)}
          </option>
        ))}
        {saved.length > 0 && (
          <optgroup label={t("automation.savedActions")}>
            {saved.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </section>
  );
}
