"use client";

import { isRuleWritable, type RuleAction, taskParentField } from "@crm/core/automation/model";
import { useState } from "react";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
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

function ActionFields({
  action,
  choices,
  onChange,
}: {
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
            label={t("automation.dueIn")}
            value={action.dueInDays}
            onChange={(dueInDays) => onChange({ ...action, dueInDays })}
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
            options={(["POST", "PUT", "GET"] as const).map((id) => ({ id, label: id }))}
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
          <p className="basis-full text-sm text-text-muted">
            {t("automation.webhookDeliveryHint")}
          </p>
        </>
      );
    case "function":
      return <FunctionFields action={action} choices={choices} onChange={onChange} />;
  }
}

/** A list of actions; `deleting` leaves out what needs the record to exist. */
export function ActionList({
  label,
  actions,
  choices,
  deleting,
  functions = true,
  only = KINDS,
  onChange,
}: {
  label: string;
  actions: readonly ActionDraft[];
  choices: EditorChoices;
  deleting: boolean;
  /** Blueprints cannot run functions. */
  functions?: boolean;
  /** Offers these kinds alone. */
  only?: readonly RuleAction["kind"][];
  onChange: (actions: ActionDraft[]) => void;
}) {
  const t = useUiTranslations();
  const kinds = KINDS.filter(
    (kind) =>
      only.includes(kind) &&
      (!deleting || AFTER_DELETE.includes(kind)) &&
      (kind !== "function" || (functions && choices.functions !== undefined)) &&
      (kind !== "create_task" || taskParentField(choices.module) !== undefined),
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
              <ActionFields
                action={action}
                choices={choices}
                onChange={(next) =>
                  onChange(
                    actions.map((other) => (other.key === key ? { key, action: next } : other)),
                  )
                }
              />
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
        value=""
        onChange={(event) => {
          const kind = kinds.find((candidate) => candidate === event.target.value);
          if (kind) onChange([...actions, { key: newKey(), action: newAction(kind) }]);
        }}
      >
        <option value="">{t("automation.addAction")}</option>
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {t(`automation.kind.${kind}`)}
          </option>
        ))}
      </select>
    </section>
  );
}
