"use client";

import type { DashboardCategory, DashboardComponent } from "@crm/core/dashboards/types";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { FormRow, MeasureFields } from "./chart-fields";
import { Choice, IncreaseChoice, NumberRow, type PartProps, useRowKeys } from "./form-parts";

/** Both measures of a quadrant or zone, their direction and where the area is divided. */
export function PlaneFields({
  draft,
  fields,
  onChange,
}: Pick<PartProps, "draft" | "fields" | "onChange">) {
  const t = useUiTranslations();
  const zone = draft.type === "zone";
  const parts = zone ? 3 : 1;
  const less = draft.lessIsBetter ?? [];
  const { borders, module } = draft;
  const splitLabel = t(zone ? "dashboards.form.zones" : "dashboards.form.benchmark");
  const axes = [
    {
      axis: "x" as const,
      label: t("dashboards.form.xMeasure"),
      measure: draft.second ?? { function: "count" as const },
      set: (second: DashboardComponent["measure"]) => onChange({ second }),
    },
    {
      axis: "y" as const,
      label: t("dashboards.form.yMeasure"),
      measure: draft.measure,
      set: (measure: DashboardComponent["measure"]) => onChange({ measure }),
    },
  ];
  return (
    <>
      {axes.map(({ axis, label, measure, set }) => (
        <div key={axis} className="space-y-2">
          <MeasureFields
            label={label}
            module={module}
            fields={fields}
            measure={measure}
            onChange={set}
          />
          {zone && (
            <FormRow label={t("dashboards.form.increase")}>
              <IncreaseChoice
                label={t("dashboards.form.increaseOf", { axis: label })}
                less={less.includes(axis)}
                onChange={(bad) =>
                  onChange({
                    lessIsBetter: bad ? [...less, axis] : less.filter((item) => item !== axis),
                  })
                }
              />
            </FormRow>
          )}
        </div>
      ))}
      {draft.size && (
        <MeasureFields
          label={t("dashboards.form.size")}
          module={module}
          fields={fields}
          measure={draft.size}
          onChange={(size) => onChange({ size })}
        />
      )}
      <FormRow label={splitLabel}>
        <Choice
          label={splitLabel}
          value={borders ? "custom" : "equal"}
          options={[
            { id: "equal", label: t("dashboards.form.equal") },
            { id: "custom", label: t("dashboards.form.customValues") },
          ]}
          onChange={(value) => {
            const none = () => Array.from({ length: parts }, () => Number.NaN);
            onChange({ borders: value === "custom" ? { x: none(), y: none() } : undefined });
          }}
        />
      </FormRow>
      {borders &&
        axes.map(({ axis, label }) => (
          <FormRow key={axis} label={label}>
            {borders[axis].map((value, index) => (
              <NumberRow
                // biome-ignore lint/suspicious/noArrayIndexKey: the number of borders is fixed.
                key={index}
                label={t("dashboards.form.border", { axis: label, count: index + 1 })}
                value={value}
                onChange={(next) =>
                  onChange({
                    borders: {
                      ...borders,
                      [axis]: borders[axis].map((old, at) =>
                        at === index ? (next ?? Number.NaN) : old,
                      ),
                    },
                  })
                }
              />
            ))}
          </FormRow>
        ))}
    </>
  );
}

/** Merges values of a picklist, or ranges of a number, into groups with a name. */
export function CategoryFields({
  draft,
  fields,
  onChange,
}: Pick<PartProps, "draft" | "fields" | "onChange">) {
  const t = useUiTranslations();
  const field = fields.find(({ apiName }) => apiName === draft.grouping?.field);
  const categories = draft.categories ?? [];
  const rows = useRowKeys(categories.length);
  const number = field !== undefined && isReportNumber(field);
  if (!field || !(number || field.dataType === "picklist")) return null;
  const blank = (): DashboardCategory =>
    number ? { name: "", from: null, to: null } : { name: "", values: [] };
  const replace = (index: number, next: DashboardCategory) =>
    onChange({ categories: categories.map((old, at) => (at === index ? next : old)) });
  const taken = (index: number) =>
    new Set(
      categories.flatMap((item, at) => (at !== index && "values" in item ? item.values : [])),
    );
  return (
    <section className="space-y-3" aria-label={t("dashboards.form.categories")}>
      <FormRow label="">
        <Checkbox
          label={t("dashboards.form.categories")}
          isSelected={draft.categories !== undefined}
          onChange={(on) => {
            if (on) rows.add();
            else rows.reset();
            onChange({ categories: on ? [blank()] : undefined });
          }}
        />
        {draft.categories && (
          <span className="text-sm text-text-muted">{t("dashboards.form.categoryHint")}</span>
        )}
      </FormRow>
      {categories.map((category, index) => {
        const count = index + 1;
        return (
          <FormRow key={rows.keys[index]} label={String(count)}>
            <div className="w-40">
              <TextField
                label={t("dashboards.form.categoryName", { count })}
                hideLabel
                maxLength={255}
                value={category.name}
                onChange={(name) => replace(index, { ...category, name })}
              />
            </div>
            {"values" in category ? (
              <MultiSelect
                label={t("dashboards.form.categoryValues", { count })}
                placeholder={t("dashboards.form.chooseValues")}
                options={(field.picklist ?? [])
                  .filter((option) => !taken(index).has(option.storedValue))
                  .map((option) => ({ id: option.storedValue, label: option.displayValue }))}
                value={category.values}
                onChange={(values) => replace(index, { ...category, values })}
              />
            ) : (
              <>
                <NumberRow
                  label={t("dashboards.form.categoryFrom", { count })}
                  value={category.from}
                  optional
                  onChange={(from) => replace(index, { ...category, from })}
                />
                <NumberRow
                  label={t("dashboards.form.categoryTo", { count })}
                  value={category.to}
                  optional
                  onChange={(to) => replace(index, { ...category, to })}
                />
              </>
            )}
            <Button
              variant="ghost"
              size="compact"
              isDisabled={categories.length === 1}
              aria-label={t("dashboards.form.removeCategory", { count })}
              onPress={() => {
                rows.remove(index);
                onChange({ categories: categories.filter((_, at) => at !== index) });
              }}
            >
              <Icons.close className="size-4" aria-hidden />
            </Button>
          </FormRow>
        );
      })}
      {draft.categories && (
        <FormRow label="">
          <Button
            variant="ghost"
            size="compact"
            isDisabled={categories.length >= 20}
            onPress={() => {
              rows.add();
              onChange({ categories: [...categories, blank()] });
            }}
          >
            {t("dashboards.form.addCategory")}
          </Button>
        </FormRow>
      )}
    </section>
  );
}
