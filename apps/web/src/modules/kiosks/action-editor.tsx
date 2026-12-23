"use client";

import type { KioskAction, KioskElement, KioskElementOf } from "@crm/core/kiosks/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import {
  ACTION_KINDS,
  type ActionKind,
  actionKindOf,
  LATER_ACTIONS,
  newAction,
  requiredRows,
} from "./draft";
import { SourceChoice } from "./element-panel";
import type { BuilderKit } from "./types";
import { FieldRows, MergeText, ValueEditor } from "./value-editor";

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
  kit,
  onChange,
}: {
  action: KioskAction;
  kit: BuilderKit;
  onChange: (action: KioskAction) => void;
}) {
  const t = useUiTranslations();
  const kind = actionKindOf(action);
  switch (action.kind) {
    case "update": {
      const module = kit.sources.find(({ ref }) => ref === action.target)?.module;
      return (
        <>
          <SourceChoice
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target, fields: [] })}
          />
          {module && (
            <FieldRows
              module={module}
              rows={action.fields}
              kit={kit}
              onChange={(fields) => onChange({ ...action, fields })}
            />
          )}
        </>
      );
    }
    case "owner":
      return (
        <>
          <SourceChoice
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target })}
          />
          <ValueEditor
            label={t("automation.newOwner")}
            module=""
            field={{
              apiName: "owner",
              label: t("automation.newOwner"),
              dataType: "ownerlookup",
              required: true,
              readOnly: false,
              unique: false,
              massUpdate: false,
              custom: true,
              views: { view: true, create: true, edit: true, quickCreate: true },
            }}
            value={action.to}
            kit={kit}
            onChange={(to) => onChange({ ...action, to })}
          />
        </>
      );
    case "add_tags":
    case "remove_tags":
      return (
        <>
          <SourceChoice
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target })}
          />
          <TagsInput value={action.tags} onChange={(tags) => onChange({ ...action, tags })} />
        </>
      );
    case "note":
      return (
        <>
          <SourceChoice
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target })}
          />
          <MergeText
            label={t("kiosks.noteTitle")}
            value={action.title}
            kit={kit}
            maxLength={120}
            onChange={(title) => onChange({ ...action, title })}
          />
          <MergeText
            label={t("kiosks.noteText")}
            value={action.text}
            kit={kit}
            rows={3}
            maxLength={4000}
            onChange={(text) => onChange({ ...action, text })}
          />
        </>
      );
    case "create":
    case "form": {
      const missing =
        action.kind === "create"
          ? requiredRows(kit.fieldsOf(action.module)).filter(
              ({ field }) => !action.fields.some((row) => row.field === field),
            )
          : [];
      return (
        <>
          {(kind === "create" || kind === "form") && (
            <Choice
              label={t("kiosks.module")}
              value={action.module}
              options={
                kind === "form"
                  ? kit.modules
                  : kit.modules.filter(({ id }) => !["Tasks", "Events", "Calls"].includes(id))
              }
              onChange={(module) => {
                kit.load(module);
                onChange({ ...action, module, fields: [] });
              }}
            />
          )}
          {action.kind === "create" && kind !== "create" && (
            <SourceChoice
              one
              optional
              value={action.parent ?? ""}
              kit={kit}
              onChange={(parent) => onChange({ ...action, parent: parent || null })}
            />
          )}
          {action.kind === "form" && (
            <p className="text-sm text-text-muted">{t("kiosks.formHint")}</p>
          )}
          <FieldRows
            module={action.module}
            rows={action.fields}
            kit={kit}
            onChange={(fields) => onChange({ ...action, fields })}
          />
          {missing.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onPress={() => onChange({ ...action, fields: [...action.fields, ...missing] })}
            >
              {t("kiosks.addRequired", { count: missing.length })}
            </Button>
          )}
          <p className="text-sm text-text-muted">{t("kiosks.createHint")}</p>
        </>
      );
    }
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
              className={controlClass}
              maxLength={2000}
              value={action.url}
              onChange={(event) => onChange({ ...action, url: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("kiosks.sentValues")}>
            <select
              multiple
              size={6}
              className={`${controlClass} h-auto`}
              value={action.values}
              onChange={(event) =>
                onChange({
                  ...action,
                  values: [...event.target.selectedOptions].map((option) => option.value),
                })
              }
            >
              {kit.references.map((field) => (
                <option key={field.apiName} value={field.apiName}>
                  {field.label}
                </option>
              ))}
            </select>
          </Labeled>
          <p className="text-sm text-text-muted">{t("kiosks.webhookHint")}</p>
        </>
      );
    case "open_record":
      return (
        <>
          <SourceChoice
            one
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target })}
          />
          <p className="text-sm text-text-muted">{t("kiosks.linkHint")}</p>
        </>
      );
    case "open_link":
      return (
        <>
          <MergeText
            label={t("kiosks.linkLabel")}
            value={action.label}
            kit={kit}
            maxLength={80}
            onChange={(label) => onChange({ ...action, label })}
          />
          <MergeText
            label={t("automation.url")}
            value={action.url}
            kit={kit}
            maxLength={2000}
            onChange={(url) => onChange({ ...action, url })}
          />
          <p className="text-sm text-text-muted">{t("kiosks.linkHint")}</p>
        </>
      );
  }
}

const ACTIVITY_MODULES: Partial<Record<ActionKind, string>> = {
  task: "Tasks",
  meeting: "Events",
  call: "Calls",
  create: "Leads",
  form: "Leads",
};

export function ActionEditor({
  element,
  kit,
  onChange,
}: {
  element: KioskElementOf<"action">;
  kit: BuilderKit;
  onChange: (element: KioskElement) => void;
}) {
  const t = useUiTranslations();
  const kind = actionKindOf(element.action);
  return (
    <section aria-label={t("kiosks.kind.action")} className="space-y-3">
      <Labeled label={t("kiosks.whatToDo")}>
        <select
          className={controlClass}
          value={kind}
          onChange={(event) => {
            const next = event.target.value as ActionKind;
            const module = ACTIVITY_MODULES[next];
            if (module) kit.load(module);
            onChange({
              ...element,
              action: newAction(next, kit.sources[0]?.ref ?? "", kit.fieldsOf),
            });
          }}
        >
          {ACTION_KINDS.map((id) => (
            <option key={id} value={id}>
              {t(`kiosks.action.${id}`)}
            </option>
          ))}
          {LATER_ACTIONS.map((id) => (
            <option key={id} disabled value={id}>
              {t(`kiosks.action.${id}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <details className="text-sm text-text-muted">
        <summary className="cursor-pointer">{t("kiosks.laterTitle")}</summary>
        <ul className="mt-1 list-disc pl-5">
          {LATER_ACTIONS.map((id) => (
            <li key={id}>{t(`kiosks.later.${id}`)}</li>
          ))}
        </ul>
      </details>
      <ActionFields
        key={`${element.id}:${kind}`}
        action={element.action}
        kit={kit}
        onChange={(action) => onChange({ ...element, action })}
      />
      <label className="flex items-start gap-2 text-md text-text">
        <input
          type="checkbox"
          className="mt-1"
          checked={element.failure !== null}
          onChange={(event) =>
            onChange({ ...element, failure: event.target.checked ? { next: null } : null })
          }
        />
        <span>
          {t("kiosks.failurePath")}
          <span className="block text-sm text-text-muted">{t("kiosks.failureHint")}</span>
        </span>
      </label>
    </section>
  );
}
