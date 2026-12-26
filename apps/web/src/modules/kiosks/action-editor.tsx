"use client";

import { FUNCTION_LIMITS } from "@crm/core/functions/limits";
import type { FunctionArgument } from "@crm/core/functions/model";
import type { KioskAction, KioskElement, KioskElementOf } from "@crm/core/kiosks/model";
import { isFileField } from "@crm/core/records";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { ArgumentValue } from "@/modules/functions/value-input";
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
import { FieldRows, MergeText, ReferenceChoice, ValueEditor } from "./value-editor";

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
    case "function": {
      const { functions } = kit;
      if (!functions) return <p className="text-sm text-text-muted">{t("kiosks.functionAdmin")}</p>;
      const chosen = functions.find(({ id }) => id === action.functionId);
      const nonFileKit: BuilderKit = {
        ...kit,
        references: kit.references.filter((field) => !isFileField(field)),
      };
      const sourceOf = (name: string) => action.arguments.find((item) => item.name === name)?.from;
      const setArg = (
        name: string,
        from: Extract<KioskAction, { kind: "function" }>["arguments"][number]["from"] | null,
      ) =>
        onChange({
          ...action,
          arguments: [
            ...action.arguments.filter((item) => item.name !== name),
            ...(from ? [{ name, from }] : []),
          ],
        });
      const renderArg = ({ name, type }: FunctionArgument) => {
        const from = sourceOf(name);
        const label = t("functions.action.value", { name });
        const mode = from?.kind ?? "";
        return (
          <div key={name} className="space-y-2 rounded-md border border-border p-3">
            <Choice
              label={`${label} (${t(`functions.types.${type}`)})`}
              value={mode}
              options={[
                { id: "", label: t("functions.action.default") },
                { id: "value", label: t("functions.action.fixed") },
                { id: "ref", label: t("kiosks.source.ref") },
                ...(type === "record"
                  ? [{ id: "record", label: t("functions.action.record") }]
                  : []),
              ]}
              onChange={(next) =>
                setArg(
                  name,
                  next === ""
                    ? null
                    : next === "value"
                      ? { kind: "value", value: null }
                      : next === "record"
                        ? { kind: "record", target: kit.sources.find((s) => !s.many)?.ref ?? "" }
                        : { kind: "ref", ref: "" },
                )
              }
            />
            {from?.kind === "value" && (
              <ArgumentValue
                label={`${label}: ${t("functions.action.fixed")}`}
                type={type}
                value={from.value}
                modules={kit.modules.map(({ id }) => id)}
                onChange={(value) =>
                  setArg(name, { kind: "value", value: value as typeof from.value })
                }
              />
            )}
            {from?.kind === "ref" && (
              <ReferenceChoice
                hideLabel
                label={label}
                value={from.ref}
                kit={nonFileKit}
                onChange={(ref) => setArg(name, { kind: "ref", ref })}
              />
            )}
            {from?.kind === "record" && (
              <SourceChoice
                one
                label={label}
                value={from.target}
                kit={kit}
                onChange={(target) => setArg(name, { kind: "record", target })}
              />
            )}
          </div>
        );
      };
      return (
        <>
          <Choice
            label={t("functions.function")}
            value={action.functionId}
            options={[
              { id: "", label: t("functions.chooseFunction") },
              ...functions.map(({ id, name }) => ({ id, label: name })),
              ...(action.functionId && !chosen
                ? [{ id: action.functionId, label: t("functions.action.gone") }]
                : []),
            ]}
            onChange={(functionId) => onChange({ ...action, functionId, arguments: [] })}
          />
          {!functions.length && (
            <p className="text-sm text-text-muted">{t("kiosks.noFunctions")}</p>
          )}
          {chosen?.arguments.map(renderArg)}
          <label className="flex items-start gap-2 text-md text-text">
            <input
              type="checkbox"
              className="mt-1"
              checked={action.wait}
              onChange={(event) => onChange({ ...action, wait: event.target.checked })}
            />
            <span>
              {t("kiosks.waitForCompletion")}
              <span className="block text-sm text-text-muted">
                {t("kiosks.functionHint", { seconds: FUNCTION_LIMITS.totalMs / 1000 })}
              </span>
            </span>
          </label>
        </>
      );
    }
    case "convert": {
      const deals = kit.fieldsOf("Deals");
      const dealField = (name: string) => deals.find(({ apiName }) => apiName === name);
      const nameField = dealField("Deal_Name");
      const dateField = dealField("Closing_Date");
      const stageField = dealField("Stage");
      const pipelineField = dealField("Pipeline");
      const firstStage = stageField?.picklist?.[0]?.storedValue ?? null;
      const setDealField = (
        key: "Deal_Name" | "Closing_Date" | "Stage" | "Pipeline",
        value: NonNullable<
          Extract<KioskAction, { kind: "convert" }>["deal"]
        >["fields"]["Deal_Name"],
      ) => {
        if (!action.deal) return;
        onChange({
          ...action,
          deal: {
            ...action.deal,
            fields: { ...action.deal.fields, [key]: value },
          },
        });
      };
      return (
        <>
          <SourceChoice
            one
            module="Leads"
            value={action.target}
            kit={kit}
            onChange={(target) => onChange({ ...action, target })}
          />
          <label className="flex items-center gap-2 text-md text-text">
            <input
              type="checkbox"
              checked={action.owner !== null}
              onChange={(event) =>
                onChange({
                  ...action,
                  owner: event.target.checked ? { kind: "ref", ref: "user.id" } : null,
                })
              }
            />
            {t("kiosks.convertOwner")}
          </label>
          {action.owner && (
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
              value={action.owner}
              kit={kit}
              onChange={(owner) => onChange({ ...action, owner })}
            />
          )}
          <label className="flex items-center gap-2 text-md text-text">
            <input
              type="checkbox"
              checked={action.deal !== null}
              // The first stage is filled in, so the fields have to be here.
              disabled={action.deal === null && !stageField}
              onChange={(event) => {
                onChange({
                  ...action,
                  deal: event.target.checked
                    ? {
                        module: "Deals",
                        fields: {
                          Deal_Name: { kind: "fixed", value: "" },
                          Closing_Date: { kind: "days", days: 30 },
                          Stage: { kind: "fixed", value: firstStage },
                        },
                      }
                    : null,
                });
              }}
            />
            {t("kiosks.convertDeal")}
          </label>
          {action.deal && (
            <div className="space-y-3 rounded-md border border-border p-3">
              {nameField && (
                <ValueEditor
                  label={`${nameField.label} *`}
                  module="Deals"
                  field={{ ...nameField, required: true }}
                  value={action.deal.fields.Deal_Name}
                  kit={kit}
                  onChange={(value) => setDealField("Deal_Name", value)}
                />
              )}
              {dateField && (
                <ValueEditor
                  label={`${dateField.label} *`}
                  module="Deals"
                  field={{ ...dateField, required: true }}
                  value={action.deal.fields.Closing_Date}
                  kit={kit}
                  onChange={(value) => setDealField("Closing_Date", value)}
                />
              )}
              {stageField && (
                <ValueEditor
                  label={`${stageField.label} *`}
                  module="Deals"
                  field={{ ...stageField, required: true }}
                  value={action.deal.fields.Stage}
                  kit={kit}
                  onChange={(value) => setDealField("Stage", value)}
                />
              )}
              {pipelineField?.picklist?.length ? (
                <ValueEditor
                  label={pipelineField.label}
                  module="Deals"
                  field={pipelineField}
                  value={action.deal.fields.Pipeline ?? { kind: "fixed", value: null }}
                  kit={kit}
                  onChange={(value) => setDealField("Pipeline", value)}
                />
              ) : null}
            </div>
          )}
          <p className="text-sm text-text-muted">{t("kiosks.convertHint")}</p>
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
            if (next === "convert") {
              kit.load("Deals");
              kit.load("Contacts");
              kit.load("Accounts");
            }
            const defaultTarget =
              next === "convert"
                ? (kit.sources.find(({ many, module: m }) => !many && m === "Leads")?.ref ?? "")
                : (kit.sources[0]?.ref ?? "");
            onChange({
              ...element,
              action: newAction(next, defaultTarget, kit.fieldsOf),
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
