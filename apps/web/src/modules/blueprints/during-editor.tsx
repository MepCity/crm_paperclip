"use client";

import { BLUEPRINT_LIMITS, isDuringField } from "@crm/core/blueprints/model";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ConditionEditor } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { conditionDraft, newKey } from "@/modules/automation-rules/draft";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type { DuringDraft } from "./draft";

const KINDS = ["field", "message", "note", "attachment", "checklist", "kiosk", "widget"] as const;
type Kind = (typeof KINDS)[number];
/** A kiosk that is switched on; one with a module opens only on its records. */
export interface KioskChoice {
  id: string;
  name: string;
  module: string | null;
}
const MERGE_EXAMPLE = { example: "$" + "{Last_Name}" };

function newItem(kind: Kind, widget: string): DuringDraft {
  const id = newKey();
  switch (kind) {
    case "field":
      return { kind, id, field: "", required: false, validation: null };
    case "message":
      return { kind, id, text: "" };
    case "checklist":
      return { kind, id, title: "", required: true, options: [{ id: newKey(), label: "" }] };
    case "widget":
      return { kind, id, widget };
    case "kiosk":
      return { kind, id, kiosk: "", required: true };
    default:
      return { kind, id, required: true };
  }
}

/** What a transition asks for, in the order the person sees it. */
export function DuringEditor({
  choices,
  processField,
  items,
  kiosks,
  widgets,
  onChange,
}: {
  choices: EditorChoices;
  processField: string;
  items: readonly DuringDraft[];
  kiosks: readonly KioskChoice[];
  widgets: readonly { id: string; name: string }[];
  onChange: (items: DuringDraft[]) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const fields = choices.fields.filter((field) => isDuringField(field, processField));
  const asked = new Set(items.flatMap((item) => (item.kind === "field" ? [item.field] : [])));
  const move = (from: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const replace = (next: DuringDraft) =>
    onChange(items.map((item) => (item.id === next.id ? next : item)));

  const required = (item: Exclude<DuringDraft, { kind: "message" | "widget" }>) => (
    <label className="flex items-center gap-2 text-md text-text">
      <input
        type="checkbox"
        checked={item.required}
        onChange={(event) => replace({ ...item, required: event.target.checked })}
      />
      {t("blueprints.markRequired")}
    </label>
  );
  const editor = (item: DuringDraft) => {
    switch (item.kind) {
      case "field": {
        const field = fields.find(({ apiName }) => apiName === item.field);
        const { validation } = item;
        return (
          <>
            <Choice
              label={t("automation.field")}
              value={item.field}
              options={[
                { id: "", label: t("criteria.selectField") },
                ...fields
                  .filter(({ apiName }) => apiName === item.field || !asked.has(apiName))
                  .map((option) => ({
                    id: option.apiName,
                    label: display.getFieldLabel(choices.module, option),
                  })),
              ]}
              onChange={(name) => replace({ ...item, field: name, validation: null })}
            />
            {required(item)}
            {field &&
              (validation ? (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <ConditionEditor
                    choices={{ ...choices, fields: [field] }}
                    draft={validation.criteria}
                    count={1}
                    first
                    onChange={(criteria) =>
                      replace({
                        ...item,
                        // Every value being fine is no check at all.
                        validation: criteria.all ? null : { ...validation, criteria },
                      })
                    }
                  />
                  <Labeled label={t("blueprints.validationMessage")}>
                    <input
                      className={controlClass}
                      maxLength={255}
                      value={validation.message}
                      onChange={(event) =>
                        replace({
                          ...item,
                          validation: { ...validation, message: event.target.value },
                        })
                      }
                    />
                  </Labeled>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() =>
                    replace({
                      ...item,
                      validation: {
                        criteria: conditionDraft({
                          pattern: "1",
                          rows: [{ field: field.apiName, comparator: "is_not_empty", value: null }],
                        } as never),
                        message: "",
                      },
                    })
                  }
                >
                  {t("blueprints.addValidation")}
                </Button>
              ))}
          </>
        );
      }
      case "message":
        return (
          <>
            <Labeled label={t("automation.message")}>
              <textarea
                className={controlClass}
                rows={3}
                maxLength={2000}
                value={item.text}
                onChange={(event) => replace({ ...item, text: event.target.value })}
              />
            </Labeled>
            <p className="text-sm text-text-muted">{t("automation.mergeHint", MERGE_EXAMPLE)}</p>
          </>
        );
      case "checklist":
        return (
          <>
            <Labeled label={t("blueprints.checklistTitle")}>
              <input
                className={controlClass}
                maxLength={255}
                value={item.title}
                onChange={(event) => replace({ ...item, title: event.target.value })}
              />
            </Labeled>
            {item.options.map((option, index) => (
              <div key={option.id} className="flex items-center gap-2">
                <input
                  aria-label={t("blueprints.checklistEntry", { count: index + 1 })}
                  className={`${controlClass} grow`}
                  maxLength={255}
                  value={option.label}
                  onChange={(event) =>
                    replace({
                      ...item,
                      options: item.options.map((other) =>
                        other.id === option.id ? { ...other, label: event.target.value } : other,
                      ),
                    })
                  }
                />
                <Button
                  variant="ghost"
                  size="sm"
                  isDisabled={item.options.length === 1}
                  aria-label={t("blueprints.removeEntry", { count: index + 1 })}
                  onPress={() =>
                    replace({
                      ...item,
                      options: item.options.filter(({ id }) => id !== option.id),
                    })
                  }
                >
                  <X className="size-3" aria-hidden="true" />
                </Button>
              </div>
            ))}
            <Button
              variant="ghost"
              size="sm"
              isDisabled={item.options.length >= 50}
              onPress={() =>
                replace({ ...item, options: [...item.options, { id: newKey(), label: "" }] })
              }
            >
              {t("blueprints.addEntry")}
            </Button>
            {required(item)}
          </>
        );
      case "widget":
        return (
          <Choice
            label={t("blueprints.item.widget")}
            value={item.widget}
            options={[
              ...widgets.map(({ id, name }) => ({ id, label: name })),
              ...(widgets.some(({ id }) => id === item.widget)
                ? []
                : [{ id: item.widget, label: t("blueprints.problem.widget_missing") }]),
            ]}
            onChange={(widget) => replace({ ...item, widget })}
          />
        );
      case "kiosk": {
        const usable = kiosks.filter(({ module }) => !module || module === choices.module);
        return (
          <>
            <Choice
              label={t("blueprints.item.kiosk")}
              value={usable.some(({ id }) => id === item.kiosk) ? item.kiosk : ""}
              options={[
                { id: "", label: t("blueprints.chooseKiosk") },
                ...usable.map(({ id, name }) => ({ id, label: name })),
              ]}
              onChange={(kiosk) => replace({ ...item, kiosk })}
            />
            {!usable.length && (
              <p className="text-sm text-text-muted">{t("blueprints.noKiosks")}</p>
            )}
            {required(item)}
          </>
        );
      }
      default:
        return required(item);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">{t("blueprints.duringHint")}</p>
      {items.map((item, index) => {
        const count = index + 1;
        return (
          <fieldset
            key={item.id}
            aria-label={t("blueprints.itemNumber", { count })}
            className="space-y-3 rounded-md border border-border p-3"
          >
            <div className="flex items-center gap-1">
              <span className="grow font-semibold text-text">
                {count}. {t(`blueprints.item.${item.kind}`)}
              </span>
              <Button
                variant="ghost"
                size="sm"
                isDisabled={index === 0}
                aria-label={t("blueprints.itemUp", { count })}
                onPress={() => move(index, index - 1)}
              >
                ↑
              </Button>
              <Button
                variant="ghost"
                size="sm"
                isDisabled={count === items.length}
                aria-label={t("blueprints.itemDown", { count })}
                onPress={() => move(index, index + 1)}
              >
                ↓
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("blueprints.itemRemove", { count })}
                onPress={() => onChange(items.filter(({ id }) => id !== item.id))}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </div>
            {editor(item)}
          </fieldset>
        );
      })}
      <select
        aria-label={t("blueprints.addItem")}
        className={controlClass}
        value=""
        disabled={items.length >= BLUEPRINT_LIMITS.duringItems}
        onChange={(event) => {
          const kind = KINDS.find((name) => name === event.target.value);
          if (kind) onChange([...items, newItem(kind, widgets[0]?.id ?? "")]);
        }}
      >
        <option value="">{t("blueprints.addItem")}</option>
        {KINDS.filter(
          (kind) =>
            (kind !== "widget" || widgets.length > 0) &&
            (!["note", "attachment", "widget"].includes(kind) ||
              !items.some((item) => item.kind === kind)),
        ).map((kind) => (
          <option key={kind} value={kind}>
            {t(`blueprints.item.${kind}`)}
          </option>
        ))}
      </select>
    </div>
  );
}
