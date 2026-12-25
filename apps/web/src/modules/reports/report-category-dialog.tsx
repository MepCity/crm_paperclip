"use client";

import {
  MAX_REPORT_CATEGORIES,
  MAX_REPORT_CATEGORY_NAME,
  type ReportCategory,
  reportCategoryShape,
  validCategoryRanges,
} from "@crm/core/definitions/report-categories";
import { reportCategoryKind } from "@crm/core/definitions/report-fields";
import type { FieldDefinition } from "@crm/core/records";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type CategoryOption,
  PicklistCategories,
  type ValueCategory,
} from "./report-category-values";

interface RangeDraft {
  id: string;
  kind: "low" | "middle" | "high";
  name: string;
  start: DecimalValue;
  end: DecimalValue;
}

function rangeDraft(kind: RangeDraft["kind"]): RangeDraft {
  return { id: crypto.randomUUID(), kind, name: "", start: null, end: null };
}

function NumberCategories({
  ranges,
  onChange,
}: {
  ranges: RangeDraft[];
  onChange(value: RangeDraft[]): void;
}) {
  const t = useUiTranslations();
  const low = ranges[0]?.kind === "low";
  const high = ranges.at(-1)?.kind === "high";
  const full = ranges.length >= MAX_REPORT_CATEGORIES;
  const remove = (id: string) => onChange(ranges.filter((row) => row.id !== id));
  const patch = (id: string, change: Partial<RangeDraft>) =>
    onChange(ranges.map((row) => (row.id === id ? { ...row, ...change } : row)));
  return (
    <section className="overflow-x-auto">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">{t("reports.category.ranges")}</h3>
        <MenuTrigger>
          <Button variant="icon" aria-label={t("reports.category.rangeSettings")}>
            <Icons.settings className="size-4" aria-hidden />
          </Button>
          <Menu aria-label={t("reports.category.rangeSettings")}>
            <MenuItem
              isDisabled={low ? ranges.length <= (high ? 2 : 1) : full}
              onAction={() => {
                const first = ranges[0];
                if (low && first) remove(first.id);
                else onChange([rangeDraft("low"), ...ranges]);
              }}
            >
              {t(low ? "reports.category.removeLow" : "reports.category.addLow")}
            </MenuItem>
            <MenuItem
              isDisabled={!high && full}
              onAction={() => {
                const last = ranges.at(-1);
                if (high && last) remove(last.id);
                else onChange([...ranges, rangeDraft("high")]);
              }}
            >
              {t(high ? "reports.category.removeHigh" : "reports.category.addHigh")}
            </MenuItem>
          </Menu>
        </MenuTrigger>
      </div>
      <table className="mt-2 w-full table-fixed sm:min-w-[34rem] text-left">
        <thead>
          <tr>
            <th scope="col" className="w-[30%]">
              {t("reports.category.categoryName")}
            </th>
            <th scope="col">{t("reports.category.start")}</th>
            <th scope="col">{t("reports.category.end")}</th>
            <td className="w-20" />
          </tr>
        </thead>
        <tbody>
          {ranges.map((row, index) => (
            <tr key={row.id}>
              <td className="py-1 pr-2">
                <TextField
                  label={t("reports.category.categoryName")}
                  hideLabel
                  placeholder={t(`reports.category.${row.kind}`)}
                  maxLength={MAX_REPORT_CATEGORY_NAME}
                  value={row.name}
                  onChange={(name) => patch(row.id, { name })}
                  isRequired
                />
              </td>
              <td className="py-1 pr-2">
                {row.kind !== "low" && (
                  <DecimalField
                    label={t("reports.category.start")}
                    hideLabel
                    isDisabled={row.kind === "high"}
                    value={row.kind === "high" ? (ranges[index - 1]?.end ?? null) : row.start}
                    onChange={(start) => patch(row.id, { start })}
                  />
                )}
              </td>
              <td className="py-1 pr-2">
                {row.kind !== "high" && (
                  <DecimalField
                    label={t("reports.category.end")}
                    hideLabel
                    value={row.end}
                    onChange={(end) => patch(row.id, { end })}
                  />
                )}
              </td>
              <td>
                <div className="flex gap-1">
                  {row.kind !== "high" && (
                    <Button
                      variant="icon"
                      aria-label={t("reports.category.addRange")}
                      isDisabled={full}
                      onPress={() =>
                        onChange([
                          ...ranges.slice(0, index + 1),
                          rangeDraft("middle"),
                          ...ranges.slice(index + 1),
                        ])
                      }
                    >
                      <Icons.plus className="size-4" aria-hidden />
                    </Button>
                  )}
                  <Button
                    variant="icon"
                    aria-label={t("reports.category.removeRange")}
                    isDisabled={
                      ranges.length === 1 || (high && row.kind !== "high" && ranges.length === 2)
                    }
                    onPress={() => remove(row.id)}
                  >
                    <Icons.close className="size-4" aria-hidden />
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Help({ text }: { text: string }) {
  return (
    <TooltipTrigger delay={0}>
      <Button variant="icon" aria-label={text}>
        <Icons.info className="size-4" aria-hidden />
      </Button>
      <Tooltip>{text}</Tooltip>
    </TooltipTrigger>
  );
}

export function ReportCategoryDialog({
  initial,
  fields,
  labelOf,
  optionsOf,
  onClose,
  onDone,
}: {
  initial: ReportCategory | null;
  fields: readonly FieldDefinition[];
  labelOf(field: FieldDefinition): string;
  optionsOf(field: FieldDefinition): CategoryOption[];
  onClose(): void;
  onDone(category: ReportCategory): void;
}) {
  const t = useUiTranslations();
  const title = useId();
  const [configure, setConfigure] = useState(false);
  const [windowOpen, setWindowOpen] = useState(false);
  const [source, setSource] = useState(initial?.source ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [defaultName, setDefaultName] = useState(initial?.defaultName ?? "");
  const [blankName, setBlankName] = useState(initial?.blankName ?? "");
  const [separateBlank, setSeparateBlank] = useState(initial?.blankName != null);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const [ranges, setRanges] = useState<RangeDraft[]>(() =>
    initial?.kind === "number"
      ? initial.ranges.map(({ name, start, end }) => ({
          ...rangeDraft(start === null ? "low" : end === null ? "high" : "middle"),
          name,
          start,
          end,
        }))
      : [rangeDraft("middle"), rangeDraft("high")],
  );
  const [categories, setCategories] = useState<ValueCategory[]>(
    initial?.kind === "picklist" ? initial.categories : [],
  );
  const offered = fields.filter(reportCategoryKind);
  const field = offered.find(({ apiName }) => apiName === source);
  const kind = field ? reportCategoryKind(field) : null;
  const mainTitle = t("reports.category.title");

  function finish() {
    setAttempted(true);
    setError("");
    if (!defaultName.trim() || (separateBlank && !blankName.trim())) return;
    const common = {
      id: initial?.id ?? crypto.randomUUID(),
      source,
      name,
      defaultName,
      blankName: separateBlank ? blankName : null,
    };
    let candidate: unknown = { ...common, kind, categories };
    if (kind === "number") {
      if (ranges.some((row) => !row.name.trim())) {
        setError(t("reports.category.nameRequired"));
        return;
      }
      const numbers = ranges.flatMap((row, index) => {
        const { kind, name } = row;
        const start = kind === "high" ? ranges[index - 1]?.end : row.start;
        if (
          (kind !== "low" && typeof start !== "number") ||
          (kind !== "high" && typeof row.end !== "number")
        )
          return [];
        return [
          {
            name,
            start: kind !== "low" && typeof start === "number" ? start : null,
            end: kind !== "high" && typeof row.end === "number" ? row.end : null,
          },
        ];
      });
      if (numbers.length !== ranges.length || !validCategoryRanges(numbers)) {
        setError(t("reports.category.invalidRanges"));
        return;
      }
      candidate = { ...common, kind, ranges: numbers };
    }
    const checked = reportCategoryShape.safeParse(candidate);
    if (checked.success) onDone(checked.data);
    else setError(t("reports.category.duplicateName"));
  }

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={title}
      isKeyboardDismissDisabled={windowOpen}
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{
        width: configure ? "min(740px, 95vw)" : "min(480px, 95vw)",
        maxHeight: "92dvh",
        overflow: "auto",
      }}
    >
      <div className="space-y-4 p-6">
        <h2 id={title} className="text-xl font-semibold">
          {mainTitle}
        </h2>
        {!configure ? (
          <>
            <div className="flex items-end gap-2">
              <SearchableSelect
                label={t("reports.category.source")}
                valueText={field ? labelOf(field) : t("reports.category.sourcePlaceholder")}
                options={offered}
                optionKey={({ apiName }) => apiName}
                optionText={labelOf}
                selectedKey={source || null}
                searchLabel={t("common.actions.search")}
                panelTitle={t("reports.category.source")}
                className="min-w-0 flex-1"
                onSelect={({ apiName }) => {
                  if (apiName !== source) {
                    setRanges([rangeDraft("middle"), rangeDraft("high")]);
                    setCategories([]);
                  }
                  setSource(apiName);
                }}
              >
                {(option) => <SelectItem id={option.apiName}>{labelOf(option)}</SelectItem>}
              </SearchableSelect>
              <Help text={t("reports.category.sourceHelp")} />
            </div>
            <TextField
              isRequired
              label={t("reports.category.name")}
              placeholder={t("reports.category.namePlaceholder")}
              maxLength={MAX_REPORT_CATEGORY_NAME}
              value={name}
              onChange={setName}
            />
          </>
        ) : (
          <>
            {kind === "number" && <NumberCategories ranges={ranges} onChange={setRanges} />}
            {kind === "picklist" && field && (
              <PicklistCategories
                categories={categories}
                options={optionsOf(field)}
                onChange={setCategories}
                onWindowChange={setWindowOpen}
              />
            )}
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextField
                  isRequired
                  label={t("reports.category.defaultName")}
                  placeholder={t("reports.category.defaultPlaceholder")}
                  maxLength={MAX_REPORT_CATEGORY_NAME}
                  value={defaultName}
                  onChange={setDefaultName}
                  isInvalid={attempted && !defaultName.trim()}
                  errorMessage={t("reports.category.defaultRequired")}
                />
              </div>
              <Help text={t("reports.category.defaultHelp")} />
            </div>
            <Checkbox
              label={t("reports.category.separateBlank")}
              isSelected={separateBlank}
              onChange={setSeparateBlank}
            />
            {separateBlank && (
              <TextField
                isRequired
                hideLabel
                label={t("reports.category.blankPlaceholder")}
                placeholder={t("reports.category.blankPlaceholder")}
                maxLength={MAX_REPORT_CATEGORY_NAME}
                value={blankName}
                onChange={setBlankName}
                isInvalid={attempted && !blankName.trim()}
                errorMessage={t("reports.category.nameRequired")}
              />
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          {configure ? (
            <Button onPress={finish}>{t("reports.builder.done")}</Button>
          ) : (
            <Button isDisabled={!kind || !name.trim()} onPress={() => setConfigure(true)}>
              {t("reports.category.next")}
            </Button>
          )}
        </div>
      </div>
    </TopAlignedModal>
  );
}
