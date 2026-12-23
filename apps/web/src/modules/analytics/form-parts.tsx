"use client";

import {
  type DashboardComponent,
  MAX_COMPONENT_CRITERIA,
  MAX_FILTER_FIELDS,
  SHORT_UNITS,
} from "@crm/core/dashboards/types";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { useEffect, useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { MultiSelect } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { FormRow, useFieldChoices } from "./chart-fields";
import { shortNumber } from "./labels";
import type { DashboardActions } from "./port";

/** A change of the form; undefined takes an optional part away. */
export type Patch = { [K in keyof DashboardComponent]?: DashboardComponent[K] | undefined };
export interface PartProps {
  draft: DashboardComponent;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  onChange(patch: Patch): void;
  /** Reports conditions that are not finished yet, by the number they belong to. */
  onIncomplete(key: string, incomplete: boolean): void;
}

export interface ModuleFields {
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  status: "idle" | "loading" | "error";
}
/** Fields and people of a module; nothing while it is loading. */
export function useModuleFields(
  actions: Pick<DashboardActions, "fields">,
  module: string,
): ModuleFields {
  const [loaded, setLoaded] = useState<(ModuleFields & { module: string }) | null>(null);
  const { fields: load } = actions;
  useEffect(() => {
    if (!module) return;
    let active = true;
    const done = (result: ModuleFields) => active && setLoaded({ ...result, module });
    load(module)
      .then((result) =>
        done(
          result.ok
            ? { ...result.value, status: "idle" }
            : { fields: [], users: [], status: "error" },
        ),
      )
      .catch(() => done({ fields: [], users: [], status: "error" }));
    return () => {
      active = false;
    };
  }, [module, load]);
  if (!module) return { fields: [], users: [], status: "idle" };
  return loaded?.module === module ? loaded : { fields: [], users: [], status: "loading" };
}

/** A number of the draft. While nothing usable is typed the draft holds NaN, or null if allowed. */
export function NumberRow({
  label,
  value,
  onChange,
  whole = false,
  min,
  max,
  optional = false,
}: {
  label: string;
  value: number | null;
  onChange(value: number | null): void;
  whole?: boolean;
  min?: number;
  max?: number;
  optional?: boolean;
}) {
  const [typed, setTyped] = useState<DecimalValue>(Number.isNaN(value) ? null : value);
  return (
    <div className="w-32">
      <DecimalField
        label={label}
        value={typed}
        {...(whole ? { maximumFractionDigits: 0 } : {})}
        {...(min === undefined ? {} : { minValue: min })}
        {...(max === undefined ? {} : { maxValue: max })}
        onChange={(next) => {
          setTyped(next);
          const fits =
            typeof next === "number" &&
            (!whole || Number.isInteger(next)) &&
            (min === undefined || next >= min) &&
            (max === undefined || next <= max);
          onChange(fits ? (next as number) : next === null && optional ? null : Number.NaN);
        }}
      />
    </div>
  );
}

/** Conditions of one number. Rows that are not finished are kept here and reported as such. */
export function CriteriaPart({
  name,
  module,
  fields,
  users,
  criteria,
  onChange,
}: {
  /** Undefined: the conditions of the component itself. */
  name?: string;
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  criteria: Criteria | null;
  onChange(criteria: Criteria | null, complete: boolean): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  /** Null: stored conditions are nested and stay as they are. */
  const [draft, setDraft] = useState<CriteriaDraft | null>(() =>
    draftFromCriteria(criteria, format.timeZone),
  );
  const change = (next: CriteriaDraft) => {
    setDraft(next);
    onChange(criteriaFromDraft(next), isDraftComplete(next, fields));
  };
  const title = name
    ? t("dashboards.form.conditionsOf", { name })
    : t("modules.observedFlows.criteriaFilter");
  if (name && draft && !draft.rows.length)
    return (
      <Button
        variant="ghost"
        size="compact"
        isDisabled={!fields.length}
        aria-label={t("dashboards.form.addConditions", { name })}
        onPress={() =>
          change({
            join: "and",
            rows: [{ id: 1, field: "", comparator: "equal", value: null, valueTo: null }],
          })
        }
      >
        + {t("modules.observedFlows.criteriaFilter")}
      </Button>
    );
  return (
    <section aria-label={title} className="space-y-3 rounded border border-border p-4">
      <h3 className="font-semibold">{title}</h3>
      {draft ? (
        <CriteriaEditor
          module={module}
          fields={fields}
          users={users}
          draft={draft}
          onChange={change}
          maxRows={MAX_COMPONENT_CRITERIA}
        />
      ) : (
        <>
          <p>{t("modules.definitionWrites.complexFilter")}</p>
          <Button variant="secondary" size="compact" onPress={() => change(EMPTY_CRITERIA)}>
            {t("reports.builder.replaceFilters")}
          </Button>
        </>
      )}
      {draft && draft.rows.length >= MAX_COMPONENT_CRITERIA && (
        <p className="text-sm text-text-muted">
          {t("dashboards.form.criteriaLimit", { count: MAX_COMPONENT_CRITERIA })}
        </p>
      )}
    </section>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: T | "";
  options: readonly { id: T | ""; label: string; disabled?: boolean }[];
  disabled?: boolean;
  onChange(value: T): void;
}) {
  return (
    <select
      className={controlClass}
      aria-label={label}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map((option) => (
        <option key={option.id} value={option.id} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Whether more is better, for one measure. */
export function IncreaseChoice({
  label,
  less,
  onChange,
}: {
  label: string;
  less: boolean;
  onChange(less: boolean): void;
}) {
  const t = useUiTranslations();
  return (
    <Choice
      label={label}
      value={less ? "less" : "more"}
      options={[
        { id: "more", label: t("dashboards.form.increaseGood") },
        { id: "less", label: t("dashboards.form.increaseBad") },
      ]}
      onChange={(value) => onChange(value === "less")}
    />
  );
}

/** Thousands, millions, … for the measures that are chosen. */
export function ShortNumberFields({
  short,
  measures,
  onChange,
}: {
  short: DashboardComponent["short"];
  /** The measures of the component with their places. */
  measures: readonly { slot: number; label: string }[];
  onChange(short: DashboardComponent["short"]): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <FormRow label="">
      <Checkbox
        label={t("dashboards.form.short")}
        isSelected={short !== undefined}
        isDisabled={!measures.length}
        onChange={(on) =>
          onChange(
            on ? { unit: "K", decimals: 1, measures: measures.map(({ slot }) => slot) } : undefined,
          )
        }
      />
      {short && (
        <>
          <Choice
            label={t("dashboards.form.shortUnit")}
            value={short.unit}
            options={SHORT_UNITS.map((unit) => ({
              id: unit,
              label: `${t(`dashboards.shortUnits.${unit}`)} (${unit})`,
            }))}
            onChange={(unit) => onChange({ ...short, unit })}
          />
          <Choice
            label={t("dashboards.form.shortDecimals")}
            value={String(short.decimals)}
            options={["0", "1", "2", "3"].map((id) => ({ id, label: id }))}
            onChange={(decimals) => onChange({ ...short, decimals: Number(decimals) })}
          />
          <span className="text-sm text-text-muted">
            {t("dashboards.form.shortExample", {
              value:
                shortNumber(
                  { K: 1555, M: 1_555_000, B: 1_555_000_000, L: 155_500, C: 15_550_000 }[
                    short.unit
                  ],
                  short,
                  format,
                ) ?? "",
            })}
          </span>
          {measures.length > 1 && (
            <MultiSelect
              label={t("dashboards.form.shortMeasures")}
              placeholder={t("dashboards.form.shortMeasures")}
              options={measures.map(({ slot, label }) => ({ id: String(slot), label }))}
              value={short.measures.map(String)}
              onChange={(chosen) =>
                onChange({ ...short, measures: chosen.map(Number).sort((a, b) => a - b) })
              }
            />
          )}
        </>
      )}
    </FormRow>
  );
}

/** Which fields people may narrow the component by on the dashboard. */
export function FilterFieldsChoice({
  module,
  fields,
  filter,
  accepts,
  onChange,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  filter: DashboardComponent["filter"];
  accepts(field: FieldDefinition): boolean;
  onChange(filter: DashboardComponent["filter"]): void;
}) {
  const t = useUiTranslations();
  const { byLabel, labelOf } = useFieldChoices(module, fields);
  return (
    <FormRow label="">
      <Checkbox
        label={t("dashboards.form.filter")}
        isSelected={filter !== undefined}
        isDisabled={!fields.length}
        onChange={(on) => onChange(on ? { fields: [], criteria: null } : undefined)}
      />
      {filter && (
        <>
          <MultiSelect
            label={t("dashboards.form.filterFields")}
            placeholder={t("dashboards.form.filterFields")}
            options={byLabel(accepts).map((field) => ({
              id: field.apiName,
              label: labelOf(field),
            }))}
            value={filter.fields}
            // Kept conditions name the old fields.
            onChange={(chosen) =>
              onChange({ fields: chosen.slice(-MAX_FILTER_FIELDS), criteria: null })
            }
          />
          <span className="text-sm text-text-muted">
            {t("dashboards.form.filterHint", { count: MAX_FILTER_FIELDS })}
          </span>
        </>
      )}
    </FormRow>
  );
}

/** Whether stored conditions still name fields that are there. */
export const isUsableCriteria = (
  criteria: Criteria | null,
  fields: readonly FieldDefinition[],
  timeZone: string,
) => {
  const draft = draftFromCriteria(criteria, timeZone);
  return draft === null || isDraftComplete(draft, fields);
};

/** Keys that stay with their rows while others are added or removed. */
export function useRowKeys(count: number) {
  const prefix = useId();
  const next = useRef(count);
  const [keys, setKeys] = useState(() =>
    Array.from({ length: count }, (_, index) => `${prefix}${index}`),
  );
  return {
    keys,
    add: () => setKeys((list) => [...list, `${prefix}${next.current++}`]),
    remove: (index: number) => setKeys((list) => list.filter((_, at) => at !== index)),
    reset: () => setKeys([]),
  };
}
