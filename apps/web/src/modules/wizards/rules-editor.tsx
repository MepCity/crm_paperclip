"use client";

import { isRuleWritable } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import type { FieldDefinition } from "@crm/core/records";
import {
  newRule,
  screenItems,
  WIZARD_LIMITS,
  type WizardRule,
  type WizardScreen,
} from "@crm/core/wizards/model";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice } from "@/modules/automation-rules/controls";
import { Conditions } from "./button-panel";
import { Checklist, type FieldLabel } from "./controls";
import type { WizardChoices } from "./types";

/** The conditional rules of one screen. */
export function RulesEditor({
  screen,
  known,
  choices,
  fieldLabel,
  onChange,
}: {
  screen: WizardScreen;
  known: ReadonlySet<string>;
  choices: WizardChoices;
  fieldLabel: FieldLabel;
  onChange: (rules: WizardRule[]) => void;
}) {
  const t = useUiTranslations();
  const { rules } = screen;
  const items = screenItems(screen);
  const fields = items.flatMap((item) =>
    item.kind === "field" ? (choices.fields.find((one) => one.apiName === item.field) ?? []) : [],
  );
  const texts = items.flatMap((item) =>
    item.kind === "text" ? [{ id: item.id, name: item.text.slice(0, 60) }] : [],
  );
  const widgets = items.flatMap((item) =>
    item.kind === "widget"
      ? [
          {
            id: item.id,
            name:
              choices.widgets?.find(({ id }) => id === item.widgetId)?.name ?? t("wizards.widget"),
          },
        ]
      : [],
  );
  const options = (list: readonly FieldDefinition[]) =>
    list.map((field) => ({ id: field.apiName, name: fieldLabel(field) }));
  const writable = fields.filter(isRuleWritable);
  const update = (rule: WizardRule) =>
    onChange(rules.map((other) => (other.id === rule.id ? rule : other)));

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-muted">{t("wizards.rulesHint")}</p>
      {!items.length && <p className="text-sm text-text-muted">{t("wizards.noTargets")}</p>}
      {rules.map((rule, index) => (
        <fieldset
          key={rule.id}
          aria-label={t("wizards.ruleNumber", { number: index + 1 })}
          className="space-y-4 rounded-md border border-border p-4"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-text">
              {t("wizards.ruleNumber", { number: index + 1 })}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("wizards.removeRule", { number: index + 1 })}
              onPress={() => onChange(rules.filter(({ id }) => id !== rule.id))}
            >
              {t("wizards.delete")}
            </Button>
          </div>
          <Choice
            label={t("wizards.applyOn")}
            value={rule.on}
            options={(["create_or_edit", "create", "edit"] as const).map((id) => ({
              id,
              label: t(`wizards.applies.${id}`),
            }))}
            onChange={(on) => update({ ...rule, on })}
          />
          <div className="space-y-2">
            <p className="text-sm text-text-muted">{t("wizards.when")}</p>
            <Conditions
              choices={choices}
              known={known}
              criteria={rule.criteria as RuleCriteria}
              onChange={(criteria) =>
                update({ ...rule, criteria: criteria as WizardRule["criteria"] })
              }
            />
          </div>
          <Checklist
            legend={t("wizards.showFields")}
            hint={t("wizards.showFieldsHint")}
            options={options(fields)}
            value={rule.showFields}
            onChange={(showFields) => update({ ...rule, showFields })}
          />
          {screen.sections.length > 0 && (
            <Checklist
              legend={t("wizards.showSections")}
              options={screen.sections.map(({ id, title }, number) => ({
                id,
                name: title || t("wizards.sectionNumber", { number: number + 1 }),
              }))}
              value={rule.showSections}
              onChange={(showSections) => update({ ...rule, showSections })}
            />
          )}
          {texts.length > 0 && (
            <Checklist
              legend={t("wizards.showTexts")}
              options={texts}
              value={rule.showTexts}
              onChange={(showTexts) => update({ ...rule, showTexts })}
            />
          )}
          {widgets.length > 0 && (
            <Checklist
              legend={t("wizards.showWidgets")}
              options={widgets}
              value={rule.showWidgets ?? []}
              onChange={(showWidgets) => update({ ...rule, showWidgets })}
            />
          )}
          <Checklist
            legend={t("wizards.requireFields")}
            options={options(fields.filter(({ readOnly }) => !readOnly))}
            value={rule.requireFields}
            onChange={(requireFields) => update({ ...rule, requireFields })}
          />
          <fieldset className="space-y-2">
            <legend className="text-sm text-text-muted">{t("wizards.setValues")}</legend>
            {rule.setValues.map((entry, position) => {
              const field = writable.find(({ apiName }) => apiName === entry.field);
              const change = (next: Partial<typeof entry>) =>
                update({
                  ...rule,
                  setValues: rule.setValues.map((other, at) =>
                    at === position ? { ...other, ...next } : other,
                  ),
                });
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
                  key={position}
                  className="flex flex-wrap items-end gap-3"
                >
                  <Choice
                    label={t("wizards.field")}
                    value={entry.field}
                    options={[
                      { id: "", label: t("wizards.choose") },
                      ...writable.map((one) => ({ id: one.apiName, label: fieldLabel(one) })),
                    ]}
                    onChange={(name) => change({ field: name, value: null })}
                  />
                  {field && (
                    <div className="flex flex-col gap-1 text-sm text-text-muted">
                      <span>{t("wizards.value")}</span>
                      <ValueInput
                        module={choices.module}
                        field={field}
                        label={t("wizards.value")}
                        value={entry.value}
                        users={choices.users}
                        onChange={(value) => change({ value: value as typeof entry.value })}
                      />
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onPress={() =>
                      update({
                        ...rule,
                        setValues: rule.setValues.filter((_, at) => at !== position),
                      })
                    }
                  >
                    {t("wizards.removeValue")}
                  </Button>
                </div>
              );
            })}
            <Button
              variant="ghost"
              size="sm"
              isDisabled={!writable.length}
              onPress={() =>
                update({ ...rule, setValues: [...rule.setValues, { field: "", value: null }] })
              }
            >
              {t("wizards.addValue")}
            </Button>
            <p className="text-sm text-text-muted">{t("wizards.setValuesHint")}</p>
          </fieldset>
          <Checklist
            legend={t("wizards.lockFields")}
            options={options(fields.filter(({ readOnly }) => !readOnly))}
            value={rule.lockFields}
            onChange={(lockFields) => update({ ...rule, lockFields })}
          />
          {rule.lockFields.length > 0 && (
            <Checklist
              legend={t("wizards.lockExcept")}
              options={accessNames(choices.profiles, t)}
              value={rule.lockExcept}
              onChange={(lockExcept) => update({ ...rule, lockExcept })}
            />
          )}
        </fieldset>
      ))}
      <Button
        variant="secondary"
        size="sm"
        isDisabled={!items.length || rules.length >= WIZARD_LIMITS.rules}
        onPress={() => onChange([...rules, newRule()])}
      >
        {t("wizards.addRule")}
      </Button>
    </div>
  );
}
