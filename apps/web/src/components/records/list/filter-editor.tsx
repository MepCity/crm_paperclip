"use client";

import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useRecordLabel } from "@/i18n/record-labels";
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

const defaultConnectedModule = "contacts";
const defaultAddressRadius = "2.00_mi";
const connectedModuleOptions = [
  { id: "contacts", label: "Contacts" },
  { id: "accounts", label: "Accounts" },
  { id: "deals", label: "Deals" },
] as const;
const addressRadiusOptions = [{ id: "2.00_mi", label: "within a radius of 2.00 mi" }] as const;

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
  const copy = useRecordLabel();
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
  ) => (
    <DecimalField
      hideLabel
      placeholder={
        name.endsWith("lower value") ? "From" : name.endsWith("upper value") ? "To" : undefined
      }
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
        label={`${label} operator`}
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
            {copy(operator.label)}
          </SelectItem>
        )}
      </Select>
      {control !== "none" && (
        <div key={draft.operatorId} className="filter-value">
          {control === "text" && (
            <TextField
              label={`${label} value`}
              hideLabel
              placeholder={copy("Type here")}
              value={typeof value === "string" ? value : ""}
              onChange={setValue}
            />
          )}
          {control === "number" &&
            number(`${label} value`, entry(value), (next) => setValue(next ?? Number.NaN))}
          {control === "range" && (
            <div className="filter-number-range">
              {number(`${label} lower value`, bounds()[0], (next) => setBound(0, next))}
              {number(`${label} upper value`, bounds()[1], (next) => setBound(1, next))}
            </div>
          )}
          {control === "role_search" && (
            <div className="filter-role-group">
              <TextField
                label={`${label} role or group search`}
                hideLabel
                placeholder="None"
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
            </div>
          )}
          {(control === "choices" || control === "users" || control === "tag") && (
            <MultiSelect
              variant={control === "users" ? "users" : "choices"}
              label={`${label} value`}
              placeholder={
                control === "users"
                  ? "Click to Select Users."
                  : control === "tag"
                    ? copy("Type here")
                    : "None"
              }
              options={editor.options ?? []}
              statusMessage={
                control === "tag"
                  ? editor.tagStatus === "loading"
                    ? "Loading tags…"
                    : editor.tagStatus === "error"
                      ? "Could not load tags."
                      : !editor.options?.length
                        ? "No tags available."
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
                label={`${label} value`}
                hideLabel
                placeholder="Type here"
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
              <Select
                label={`${label} module`}
                hideLabel
                variant="filter"
                items={connectedModuleOptions}
                value={draft.connectedModule ?? defaultConnectedModule}
                onChange={(key) => onChange({ ...draft, connectedModule: String(key) })}
              >
                {(option) => (
                  <SelectItem variant="filter" id={option.id}>
                    {option.label}
                  </SelectItem>
                )}
              </Select>
            </div>
          )}
          {control === "address_nearby" && (
            <div className="filter-address-nearby">
              <TextField
                label={`${label} location`}
                hideLabel
                placeholder="Choose Location"
                value={typeof value === "string" ? value : ""}
                onChange={setValue}
              />
              <Select
                label={`${label} radius`}
                hideLabel
                variant="filter"
                items={addressRadiusOptions}
                value={draft.addressRadius ?? defaultAddressRadius}
                onChange={(key) => onChange({ ...draft, addressRadius: String(key) })}
              >
                {(option) => (
                  <SelectItem variant="filter" id={option.id}>
                    {option.label}
                  </SelectItem>
                )}
              </Select>
            </div>
          )}
          {control === "state" && (
            <Select
              label={`${label} value`}
              hideLabel
              variant="filter"
              items={[
                { id: "selected", label: "Selected" },
                { id: "not_selected", label: "Not Selected" },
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
                  label={`${label} value`}
                  value={entry(value)}
                  maximumFractionDigits={0}
                  minValue={0}
                  onChange={(next) => setValue(next ?? Number.NaN)}
                />
              </div>
              <Select
                label={`${label} unit`}
                hideLabel
                variant="filter"
                items={[
                  { id: "days", label: "days" },
                  { id: "weeks", label: "weeks" },
                  { id: "months", label: "months" },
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
              label={`${label} value`}
              hideLabel
              placeholder="DD.MM.YYYY"
              value={typeof value === "string" ? value : ""}
              onChange={setValue}
            />
          )}
          {control === "date_range" && (
            <div className="filter-date-range">
              <div className="filter-date-range-from">
                <TextField
                  label={`${label} from date`}
                  hideLabel
                  placeholder="From Date"
                  value={Array.isArray(value) && typeof value[0] === "string" ? value[0] : ""}
                  onChange={(from) =>
                    setValue([
                      from,
                      Array.isArray(value) && typeof value[1] === "string" ? value[1] : "",
                    ])
                  }
                />
                <span className="filter-date-range-separator" aria-hidden>
                  -
                </span>
              </div>
              <TextField
                label={`${label} to date`}
                hideLabel
                placeholder="To Date"
                value={Array.isArray(value) && typeof value[1] === "string" ? value[1] : ""}
                onChange={(to) =>
                  setValue([
                    Array.isArray(value) && typeof value[0] === "string" ? value[0] : "",
                    to,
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
