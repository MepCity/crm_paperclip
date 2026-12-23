"use client";

import type { FieldDefinition } from "@crm/core/records";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { type FormTest, type QueryForm, testsOf } from "./query-form";
import { kindOfField, usableKind } from "./query-kinds";

const NAMES: Record<FormTest, string> = {
  "=": "equal",
  "!=": "notEqual",
  contains: "contains",
  starts: "starts",
  ends: "ends",
  "<": "less",
  "<=": "lessEqual",
  ">": "greater",
  ">=": "greaterEqual",
  "is null": "empty",
  "is not null": "notEmpty",
};

/** The query as a form: one module, its fields, conditions, an order and a number of rows. */
/** The API name of the record number, the same in every language. */
const ID = "id";

export function QueryBuilder({
  form,
  modules,
  fields = [],
  onChange,
}: {
  form: QueryForm;
  modules: readonly string[];
  fields?: readonly FieldDefinition[];
  onChange: (form: QueryForm) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const labelOf = (field: FieldDefinition) => display.getFieldLabel(form.module, field);
  const usable = fields
    .filter((field) => field.apiName !== ID && usableKind(field))
    .toSorted((a, b) => labelOf(a).localeCompare(labelOf(b), display.language));
  const id = { id: "id", label: ID };
  const options = [id, ...usable.map((field) => ({ id: field.apiName, label: labelOf(field) }))];
  const known = new Map(fields.map((field) => [field.apiName, field]));
  // A name the module does not have (any more) stays visible, so that it can be removed.
  const withName = (name: string) =>
    options.some((option) => option.id === name)
      ? options
      : [...options, { id: name, label: name }];
  const kindOf = (name: string) => {
    const field = known.get(name);
    return field ? kindOfField(field) : name === "id" ? "other" : "text";
  };
  const setCondition = (index: number, next: Partial<QueryForm["conditions"][number]>) =>
    onChange({
      ...form,
      conditions: form.conditions.map((item, at) => (at === index ? { ...item, ...next } : item)),
    });
  return (
    <div className="space-y-4">
      <Choice
        label={t("developer.queries.module")}
        value={form.module}
        options={(modules.includes(form.module) ? modules : [...modules, form.module]).map(
          (name) => ({ id: name, label: display.getModulePlural(name) }),
        )}
        onChange={(module) =>
          onChange({ ...form, module, fields: ["id"], conditions: [], sort: null })
        }
      />
      <fieldset className="space-y-2">
        <legend className="text-sm text-text-muted">{t("developer.queries.fields")}</legend>
        <ul className="flex flex-wrap gap-2">
          {form.fields.map((name) => {
            const label = withName(name).find((option) => option.id === name)?.label ?? name;
            return (
              <li
                key={name}
                className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm text-text"
              >
                {label}
                {form.fields.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("developer.common.deleteOf", { name: label })}
                    onPress={() =>
                      onChange({ ...form, fields: form.fields.filter((item) => item !== name) })
                    }
                  >
                    <span aria-hidden="true">{"\u00d7"}</span>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <select
          aria-label={t("developer.queries.addField")}
          className={controlClass}
          value=""
          onChange={(event) => onChange({ ...form, fields: [...form.fields, event.target.value] })}
        >
          <option value="">{t("developer.queries.addField")}</option>
          {options
            .filter((option) => !form.fields.includes(option.id))
            .map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
        </select>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm text-text-muted">{t("developer.queries.conditions")}</legend>
        {form.conditions.length > 1 && (
          <Choice
            hideLabel
            label={t("developer.queries.match")}
            value={form.match}
            options={(["all", "any"] as const).map((match) => ({
              id: match,
              label: t(`developer.queries.matches.${match}`),
            }))}
            onChange={(match) => onChange({ ...form, match })}
          />
        )}
        {form.conditions.map((item, index) => {
          const kind = kindOf(item.field);
          const picklist = known.get(item.field)?.picklist;
          const list = `query-values-${index}`;
          const bare = item.test === "is null" || item.test === "is not null";
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a condition has no other identity
            <div key={index} className="flex flex-wrap items-center gap-2">
              <Choice
                hideLabel
                label={t("developer.queries.conditionField", { number: index + 1 })}
                value={item.field}
                options={withName(item.field)}
                onChange={(field) =>
                  setCondition(index, {
                    field,
                    test: "=",
                    value: kindOf(field) === "boolean" ? "true" : "",
                  })
                }
              />
              <Choice
                hideLabel
                label={t("developer.queries.conditionTest", { number: index + 1 })}
                value={item.test}
                options={testsOf(kind).map((test) => ({
                  id: test,
                  label: t(`developer.queries.tests.${NAMES[test]}` as "developer.queries.match"),
                }))}
                onChange={(test) => setCondition(index, { test })}
              />
              {!bare &&
                (kind === "boolean" ? (
                  <Choice
                    hideLabel
                    label={t("developer.queries.conditionValue", { number: index + 1 })}
                    value={item.value}
                    options={[
                      { id: "true", label: t("developer.variables.yes") },
                      { id: "false", label: t("developer.variables.no") },
                    ]}
                    onChange={(value) => setCondition(index, { value })}
                  />
                ) : (
                  <>
                    <input
                      aria-label={t("developer.queries.conditionValue", { number: index + 1 })}
                      className={controlClass}
                      list={picklist ? list : undefined}
                      placeholder={kind === "date" ? "2026-12-31" : undefined}
                      value={item.value}
                      onChange={(event) => setCondition(index, { value: event.target.value })}
                    />
                    {picklist && (
                      <datalist id={list}>
                        {picklist.map((option) => (
                          <option key={option.storedValue} value={option.storedValue}>
                            {display.getPicklistOptionLabel(form.module, item.field, option)}
                          </option>
                        ))}
                      </datalist>
                    )}
                  </>
                ))}
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("developer.queries.removeCondition", { number: index + 1 })}
                onPress={() =>
                  onChange({
                    ...form,
                    conditions: form.conditions.filter((_, at) => at !== index),
                  })
                }
              >
                {t("developer.common.delete")}
              </Button>
            </div>
          );
        })}
        <Button
          variant="secondary"
          size="sm"
          onPress={() =>
            onChange({
              ...form,
              conditions: [...form.conditions, { field: "id", test: "is not null", value: "" }],
            })
          }
        >
          {t("developer.queries.addCondition")}
        </Button>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Choice
          label={t("developer.queries.sort")}
          value={form.sort?.field ?? ""}
          options={[
            { id: "", label: t("developer.common.none") },
            ...(form.sort ? withName(form.sort.field) : options),
          ]}
          onChange={(field) =>
            onChange({ ...form, sort: field ? { field, order: form.sort?.order ?? "asc" } : null })
          }
        />
        {form.sort && (
          <Choice
            label={t("developer.queries.order")}
            value={form.sort.order}
            options={(["asc", "desc"] as const).map((order) => ({
              id: order,
              label: t(`developer.queries.orders.${order}`),
            }))}
            onChange={(order) =>
              form.sort && onChange({ ...form, sort: { field: form.sort.field, order } })
            }
          />
        )}
        <Labeled label={t("developer.queries.limit")}>
          <input
            type="number"
            min={0}
            className={controlClass}
            value={form.limit}
            onChange={(event) => onChange({ ...form, limit: event.target.value })}
          />
        </Labeled>
      </div>
    </div>
  );
}
