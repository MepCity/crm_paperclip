"use client";

import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { displayDateToIso, isValidDisplayDateRange } from "@/lib/records/filter-date-input";
import {
  type AppliedFilterValue,
  type DateUnit,
  type FilterFieldType,
  type FilterOperator,
  type FilterOperatorId,
  filterFieldTypesWithApplyBlocked,
  filterOperators,
  operatorsWithoutCriteriaSupport,
} from "@/lib/records/filter-operators";
import type { TagModule } from "@/lib/records/tags";
import { useDateMask } from "@/lib/records/use-date-mask";

const defaultConnectedModule = "contacts";
const defaultAddressRadius = "2.00_mi";
const connectedModuleOptions: readonly { id: string; labelKey: MessageKey }[] = [
  { id: "contacts", labelKey: "metadata.modules.Contacts.plural" },
  { id: "accounts", labelKey: "metadata.modules.Accounts.plural" },
  { id: "deals", labelKey: "metadata.modules.Deals.plural" },
];
const addressRadiusOptions: readonly { id: string; labelKey: MessageKey }[] = [
  { id: "2.00_mi", labelKey: "recordUi.filters.radius2mi" },
];

export interface FilterEditorDefinition {
  fieldType: FilterFieldType;
  options?: readonly MultiSelectOption[];
  currencyCode?: string;
  tagModule?: TagModule;
  tagStatus?: "loading" | "ready" | "error";
}
/**
 * NaN is an empty number input and text an entry that is not a number; neither is ever emitted by
 * onApply, as `isFilterComplete` holds the filter back.
 */
export interface FilterDraft {
  operatorId: FilterOperatorId;
  value: AppliedFilterValue;
  daysUnit?: DateUnit;
  connectedModule?: string;
  addressRadius?: string;
}
export function initialFilterDraft(editor: FilterEditorDefinition): FilterDraft {
  const operatorId = filterOperators[editor.fieldType].defaultOperator;
  return {
    operatorId,
    value: editor.fieldType === "boolean" ? true : null,
    daysUnit: "days",
    connectedModule: defaultConnectedModule,
    addressRadius: defaultAddressRadius,
  };
}
export function draftOperator(
  editor: FilterEditorDefinition,
  draft: FilterDraft,
): FilterOperator | undefined {
  return filterOperators[editor.fieldType].operators.find(
    (operator) => operator.id === draft.operatorId,
  );
}
export function isFilterComplete(editor: FilterEditorDefinition, draft: FilterDraft): boolean {
  if (filterFieldTypesWithApplyBlocked.has(editor.fieldType)) return false;
  if (operatorsWithoutCriteriaSupport.has(draft.operatorId)) return false;
  const control = draftOperator(editor, draft)?.control;
  const value = draft.value;
  switch (control) {
    case "none":
      return true;
    case "text":
      return typeof value === "string" && value.trim().length > 0;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "range":
      return (
        Array.isArray(value) &&
        value.length === 2 &&
        value.every((v) => typeof v === "number" && Number.isFinite(v))
      );
    case "choices":
    case "users":
    case "tag":
      return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(
          (v) => typeof v === "string" && editor.options?.some((option) => option.id === v),
        )
      );
    case "role_search":
    case "connected_to":
    case "address_nearby":
      return false;
    case "state":
      return typeof value === "boolean";
    case "days": {
      if (typeof value !== "number" || !Number.isSafeInteger(value)) return false;
      if (draft.operatorId === "previous" || draft.operatorId === "next") return value >= 1;
      return value >= 0;
    }
    case "date":
      return typeof value === "string" && displayDateToIso(value) !== null;
    case "date_range":
      return (
        Array.isArray(value) &&
        typeof value[0] === "string" &&
        typeof value[1] === "string" &&
        isValidDisplayDateRange(value[0], value[1])
      );
    default:
      return false;
  }
}
export function FilterEditor({
  label,
  editor,
  draft,
  onChange,
}: {
  label: string;
  editor: FilterEditorDefinition;
  draft: FilterDraft;
  onChange: (draft: FilterDraft) => void;
}) {
  const t = useUiTranslations();
  const mask = useDateMask();
  const aria = (key: MessageKey) => t(key, { label });
  const operators: readonly FilterOperator[] = filterOperators[editor.fieldType].operators;
  const control = draftOperator(editor, draft)?.control;
  const value = draft.value;
  const setValue = (value: AppliedFilterValue) => onChange({ ...draft, value });
  const entry = (next: AppliedFilterValue | undefined): DecimalValue =>
    typeof next === "number" || typeof next === "string" ? next : null;
  const bounds = (): [number | string, number | string] => {
    const pair = Array.isArray(value) ? value : [];
    return [entry(pair[0]) ?? Number.NaN, entry(pair[1]) ?? Number.NaN];
  };
  const setBound = (index: 0 | 1, next: DecimalValue) => {
    const pair = bounds();
    pair[index] = next ?? Number.NaN;
    setValue(pair as AppliedFilterValue);
  };
  const number = (
    name: string,
    current: DecimalValue,
    change: (next: DecimalValue) => void,
    placeholder?: string,
  ) => (
    <DecimalField
      hideLabel
      placeholder={placeholder}
      label={name}
      value={current}
      onChange={change}
      prefix={
        editor.currencyCode && (
          <span className="flex items-center pl-1 text-sm text-text">{editor.currencyCode}</span>
        )
      }
    />
  );
  return (
    <div className="filter-editor" data-field-type={editor.fieldType}>
      <Select
        label={aria("recordUi.filters.operatorOf")}
        hideLabel
        variant="filter"
        items={operators}
        value={draft.operatorId}
        onChange={(key) => {
          const operator = operators.find((operator) => operator.id === key);
          if (operator && operator.id !== draft.operatorId)
            onChange({
              operatorId: operator.id,
              value: operator.control === "state" ? true : null,
              daysUnit: operator.control === "days" ? "days" : draft.daysUnit,
            });
        }}
      >
        {(operator) => (
          <SelectItem variant="filter" id={operator.id}>
            {t(operator.labelKey)}
          </SelectItem>
        )}
      </Select>
      {control !== "none" && (
        <div key={draft.operatorId} className="filter-value">
          {control === "text" && (
            <TextField
              label={aria("recordUi.filters.valueOf")}
              hideLabel
              placeholder={t("records.chrome.typeHere")}
              value={typeof value === "string" ? value : ""}
              onChange={setValue}
            />
          )}
          {control === "number" &&
            number(aria("recordUi.filters.valueOf"), entry(value), (next) =>
              setValue(next ?? Number.NaN),
            )}
          {control === "range" && (
            <div className="filter-number-range">
              {number(
                aria("recordUi.filters.lowerValueOf"),
                bounds()[0],
                (next) => setBound(0, next),
                t("recordUi.filters.from"),
              )}
              {number(
                aria("recordUi.filters.upperValueOf"),
                bounds()[1],
                (next) => setBound(1, next),
                t("recordUi.filters.to"),
              )}
            </div>
          )}
          {control === "role_search" && (
            <div className="filter-role-group">
              <TextField
                label={aria("recordUi.filters.roleSearchOf")}
                hideLabel
                placeholder={t("records.convert.noRole")}
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
            </div>
          )}
          {(control === "choices" || control === "users" || control === "tag") && (
            <MultiSelect
              variant={control === "users" ? "users" : "choices"}
              label={aria("recordUi.filters.valueOf")}
              placeholder={
                control === "users"
                  ? t("recordUi.filters.selectUsers")
                  : control === "tag"
                    ? t("records.chrome.typeHere")
                    : t("records.convert.noRole")
              }
              options={editor.options ?? []}
              statusMessage={
                control === "tag"
                  ? editor.tagStatus === "loading"
                    ? t("records.utilities.loadingTags")
                    : editor.tagStatus === "error"
                      ? t("recordUi.filters.tagsLoadFailed")
                      : !editor.options?.length
                        ? t("recordUi.filters.noTags")
                        : undefined
                  : undefined
              }
              value={
                Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []
              }
              onChange={setValue}
            />
          )}
          {control === "connected_to" && (
            <div className="filter-connected-to">
              <TextField
                label={aria("recordUi.filters.valueOf")}
                hideLabel
                placeholder={t("records.chrome.typeHere")}
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
              <Select
                label={aria("recordUi.filters.moduleOf")}
                hideLabel
                variant="filter"
                items={connectedModuleOptions}
                value={draft.connectedModule ?? defaultConnectedModule}
                onChange={(key) => onChange({ ...draft, connectedModule: String(key) })}
              >
                {(option) => (
                  <SelectItem variant="filter" id={option.id}>
                    {t(option.labelKey)}
                  </SelectItem>
                )}
              </Select>
            </div>
          )}
          {control === "address_nearby" && (
            <div className="filter-address-nearby">
              <TextField
                label={aria("recordUi.filters.locationOf")}
                hideLabel
                placeholder={t("recordUi.filters.chooseLocation")}
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
              <Select
                label={aria("recordUi.filters.radiusOf")}
                hideLabel
                variant="filter"
                items={addressRadiusOptions}
                value={draft.addressRadius ?? defaultAddressRadius}
                onChange={(key) => onChange({ ...draft, addressRadius: String(key) })}
              >
                {(option) => (
                  <SelectItem variant="filter" id={option.id}>
                    {t(option.labelKey)}
                  </SelectItem>
                )}
              </Select>
            </div>
          )}
          {control === "state" && (
            <Select
              label={aria("recordUi.filters.valueOf")}
              hideLabel
              variant="filter"
              items={[
                { id: "selected", label: t("recordUi.filters.selected") },
                { id: "not_selected", label: t("recordUi.filters.notSelected") },
              ]}
              value={value === false ? "not_selected" : "selected"}
              onChange={(key) => setValue(key === "selected")}
            >
              {(option) => (
                <SelectItem variant="filter" id={option.id}>
                  {option.label}
                </SelectItem>
              )}
            </Select>
          )}
          {control === "days" && (
            <div className="filter-days-control flex min-w-0 items-start gap-1">
              <div className="min-w-0 flex-1">
                <DecimalField
                  hideLabel
                  label={aria("recordUi.filters.valueOf")}
                  value={entry(value)}
                  maximumFractionDigits={0}
                  minValue={0}
                  onChange={(next) => setValue(next ?? Number.NaN)}
                />
              </div>
              <Select
                label={aria("recordUi.filters.unitOf")}
                hideLabel
                variant="filter"
                items={[
                  { id: "days", label: t("recordUi.filters.days") },
                  { id: "weeks", label: t("recordUi.filters.weeks") },
                  { id: "months", label: t("recordUi.filters.months") },
                ]}
                value={draft.daysUnit ?? "days"}
                onChange={(key) => onChange({ ...draft, daysUnit: key as DateUnit })}
              >
                {(option) => (
                  <SelectItem variant="filter" id={option.id}>
                    {option.label}
                  </SelectItem>
                )}
              </Select>
            </div>
          )}
          {control === "date" && (
            <TextField
              label={aria("recordUi.filters.valueOf")}
              hideLabel
              placeholder={mask.placeholder}
              value={typeof value === "string" ? mask.fromFilter(value) : ""}
              onChange={(typed) => setValue(mask.toFilter(typed))}
            />
          )}
          {control === "date_range" && (
            <div className="filter-date-range">
              <div className="filter-date-range-from">
                <TextField
                  label={aria("recordUi.filters.fromDateOf")}
                  hideLabel
                  placeholder={t("recordUi.filters.fromDate")}
                  value={
                    Array.isArray(value) && typeof value[0] === "string"
                      ? mask.fromFilter(value[0])
                      : ""
                  }
                  onChange={(from) =>
                    setValue([
                      mask.toFilter(from),
                      Array.isArray(value) && typeof value[1] === "string" ? value[1] : "",
                    ])
                  }
                />
                <span className="filter-date-range-separator" aria-hidden>
                  -
                </span>
              </div>
              <TextField
                label={aria("recordUi.filters.toDateOf")}
                hideLabel
                placeholder={t("recordUi.filters.toDate")}
                value={
                  Array.isArray(value) && typeof value[1] === "string"
                    ? mask.fromFilter(value[1])
                    : ""
                }
                onChange={(to) =>
                  setValue([
                    Array.isArray(value) && typeof value[0] === "string" ? value[0] : "",
                    mask.toFilter(to),
                  ])
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
