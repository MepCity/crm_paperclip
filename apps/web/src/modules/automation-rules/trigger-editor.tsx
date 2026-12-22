"use client";

import type { RuleTrigger } from "@crm/core/automation/model";
import { isDayField } from "@/components/records/criteria/criteria-draft";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled, WholeNumber } from "./controls";
import type { EditorChoices } from "./types";

type FieldTrigger = Extract<RuleTrigger, { kind: "field" }>;
type DateTrigger = Extract<RuleTrigger, { kind: "date" }>;

const PLAIN = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "boolean",
  "integer",
  "currency",
  "double",
  "date",
  "ownerlookup",
];

const START: Record<RuleTrigger["kind"], RuleTrigger> = {
  record: { kind: "record", on: "create", repeat: true },
  field: { kind: "field", match: "any", fields: [{ field: "" }], repeat: true },
  note: { kind: "note" },
  date: {
    kind: "date",
    field: "",
    amount: 0,
    unit: "days",
    direction: "on",
    time: "09:00",
    recurrence: "once",
  },
};

function FieldChanges({
  trigger,
  choices,
  onChange,
}: {
  trigger: FieldTrigger;
  choices: EditorChoices;
  onChange: (trigger: RuleTrigger) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { module, fields, users } = choices;
  const watched = fields.filter(
    (field) => !["Modified_Time", "Modified_By", "Created_Time", "Tag"].includes(field.apiName),
  );
  const update = (at: number, value: FieldTrigger["fields"][number]) =>
    onChange({
      ...trigger,
      fields: trigger.fields.map((item, index) => (index === at ? value : item)),
    });
  return (
    <div className="space-y-3">
      {trigger.fields.length > 1 && (
        <Choice
          label={t("automation.when.match")}
          value={trigger.match}
          options={[
            { id: "any", label: t("automation.when.any") },
            { id: "all", label: t("automation.when.all") },
          ]}
          onChange={(match) => onChange({ ...trigger, match })}
        />
      )}
      {trigger.fields.map((item, index) => {
        const count = index + 1;
        const field = watched.find(({ apiName }) => apiName === item.field);
        const input = field && {
          ...field,
          dataType: isDayField(field) ? ("date" as const) : field.dataType,
        };
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are fully controlled
          <div key={index} className="flex flex-wrap items-center gap-3">
            <select
              aria-label={t("automation.when.changedField", { count })}
              className={controlClass}
              value={item.field}
              onChange={(event) => update(index, { field: event.target.value })}
            >
              <option value="">{t("criteria.selectField")}</option>
              {watched.map((option) => (
                <option key={option.apiName} value={option.apiName}>
                  {display.getFieldLabel(module, option)}
                </option>
              ))}
            </select>
            {input && PLAIN.includes(input.dataType) && !input.acceptsJsonArray && (
              <>
                <Choice
                  hideLabel
                  label={t("automation.when.changesTo", { count })}
                  value={item.to === undefined ? "any" : "value"}
                  options={[
                    { id: "any", label: t("automation.when.toAny") },
                    { id: "value", label: t("automation.when.toValue") },
                  ]}
                  onChange={(how) =>
                    update(index, {
                      field: item.field,
                      ...(how === "value" ? { to: null } : {}),
                    })
                  }
                />
                {item.to !== undefined && (
                  <ValueInput
                    module={module}
                    field={input}
                    label={t("automation.when.newValue", { count })}
                    value={item.to}
                    users={users}
                    onChange={(to) =>
                      update(index, { field: item.field, to: to as string | number | boolean })
                    }
                  />
                )}
              </>
            )}
            {trigger.fields.length > 1 && (
              <Button
                variant="ghost"
                aria-label={t("automation.when.removeField", { count })}
                onPress={() =>
                  onChange({ ...trigger, fields: trigger.fields.filter((_, at) => at !== index) })
                }
              >
                {t("criteria.remove")}
              </Button>
            )}
          </div>
        );
      })}
      <Button
        variant="ghost"
        isDisabled={trigger.fields.length >= 10}
        onPress={() => onChange({ ...trigger, fields: [...trigger.fields, { field: "" }] })}
      >
        {t("automation.when.addField")}
      </Button>
    </div>
  );
}

function DateFields({
  trigger,
  choices,
  onChange,
}: {
  trigger: DateTrigger;
  choices: EditorChoices;
  onChange: (trigger: RuleTrigger) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Choice
        label={t("automation.when.dateField")}
        value={trigger.field}
        options={[
          { id: "", label: t("criteria.selectField") },
          ...choices.fields.filter(isDayField).map((field) => ({
            id: field.apiName,
            label: display.getFieldLabel(choices.module, field),
          })),
        ]}
        onChange={(field) => onChange({ ...trigger, field })}
      />
      {trigger.direction !== "on" && (
        <>
          <WholeNumber
            min={0}
            label={t("automation.amount")}
            value={trigger.amount}
            onChange={(amount) => onChange({ ...trigger, amount: amount as number })}
          />
          <Choice
            label={t("automation.unit")}
            value={trigger.unit}
            options={(
              ["minutes", "hours", "days", "business_days", "weeks", "months"] as const
            ).map((id) => ({
              id,
              label: t(`automation.units.${id}`),
            }))}
            onChange={(unit) => onChange({ ...trigger, unit })}
          />
        </>
      )}
      <Choice
        label={t("automation.when.direction")}
        value={trigger.direction}
        options={[
          { id: "before", label: t("automation.when.before") },
          { id: "on", label: t("automation.when.onDate") },
          { id: "after", label: t("automation.when.after") },
        ]}
        onChange={(direction) =>
          onChange({ ...trigger, direction, amount: direction === "on" ? 0 : trigger.amount || 1 })
        }
      />
      <Labeled label={t("automation.when.time")}>
        <input
          type="time"
          className={controlClass}
          value={trigger.time ?? ""}
          onChange={(event) => onChange({ ...trigger, time: event.target.value || null })}
        />
      </Labeled>
      <Choice
        label={t("automation.when.recurrence")}
        value={trigger.recurrence}
        options={(["once", "monthly", "yearly"] as const).map((id) => ({
          id,
          label: t(`automation.when.${id}`),
        }))}
        onChange={(recurrence) => onChange({ ...trigger, recurrence })}
      />
    </div>
  );
}

/** What starts a rule. */
export function TriggerEditor({
  trigger,
  choices,
  onChange,
}: {
  trigger: RuleTrigger;
  choices: EditorChoices;
  onChange: (trigger: RuleTrigger) => void;
}) {
  const t = useUiTranslations();
  const edits =
    trigger.kind === "field" ||
    (trigger.kind === "record" && ["edit", "create_or_edit"].includes(trigger.on));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Choice
          label={t("automation.when.kind")}
          value={trigger.kind}
          options={(["record", "field", "note", "date"] as const).map((id) => ({
            id,
            label: t(`automation.when.${id}`),
          }))}
          onChange={(kind) => onChange(START[kind])}
        />
        {trigger.kind === "record" && (
          <Choice
            label={t("automation.when.on")}
            value={trigger.on}
            options={(["create", "edit", "create_or_edit", "delete"] as const).map((id) => ({
              id,
              label: t(`automation.when.${id}`),
            }))}
            onChange={(on) => onChange({ ...trigger, on })}
          />
        )}
      </div>
      {trigger.kind === "field" && (
        <FieldChanges trigger={trigger} choices={choices} onChange={onChange} />
      )}
      {trigger.kind === "date" && (
        <DateFields trigger={trigger} choices={choices} onChange={onChange} />
      )}
      {edits && (
        <label className="flex items-center gap-2 text-md text-text">
          <input
            type="checkbox"
            checked={trigger.repeat}
            onChange={(event) => onChange({ ...trigger, repeat: event.target.checked })}
          />
          {t("automation.when.repeat")}
        </label>
      )}
    </div>
  );
}
