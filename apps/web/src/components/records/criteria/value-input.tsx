"use client";

import type { CriteriaValue, FieldDataType, FieldDefinition, FieldValue } from "@crm/core/records";
import { useId } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "./control-class";
import { isCriteriaToken, RELATIVE_DAYS, relativeDay, relativeDayName } from "./criteria-draft";

export interface ValueUser {
  id: string;
  name: string;
}

const CURRENT_USER = "current-user";
/** A condition compares with one short text or one record. */
const ENTRY_TYPES: Partial<Record<FieldDataType, FieldDataType>> = {
  textarea: "text",
  multiselectlookup: "lookup",
};

/** One typed value for a field: choices for closed fields, the record form's own input otherwise. */
export function ValueInput({
  module,
  field,
  label,
  value,
  users,
  relative = false,
  onChange,
}: {
  module: string;
  field: FieldDefinition;
  label: string;
  value: CriteriaValue;
  users: readonly ValueUser[];
  /** Offers days such as "this month" next to a date. */
  relative?: boolean;
  onChange: (value: CriteriaValue) => void;
}) {
  const t = useUiTranslations();
  const id = useId();
  const display = useMetadataDisplayAdapter();
  const options =
    field.dataType === "boolean"
      ? [
          { id: "true", label: t("criteria.yes") },
          { id: "false", label: t("criteria.no") },
        ]
      : field.dataType === "picklist"
        ? (field.picklist ?? []).map((option) => ({
            id: option.storedValue,
            label: display.getPicklistOptionLabel(module, field.apiName, option, field.globalSet),
          }))
        : field.dataType === "ownerlookup"
          ? [
              { id: CURRENT_USER, label: t("criteria.currentUser") },
              ...users.map((user) => ({ id: user.id, label: user.name })),
            ]
          : null;
  if (options)
    return (
      <select
        aria-label={label}
        className={controlClass}
        value={value === null ? "" : isCriteriaToken(value) ? CURRENT_USER : String(value)}
        onChange={(event) => {
          const next = event.target.value;
          onChange(
            next === ""
              ? null
              : next === CURRENT_USER
                ? { token: "CURRENTUSER" }
                : field.dataType === "boolean"
                  ? next === "true"
                  : next,
          );
        }}
      >
        <option value="">{t("criteria.selectValue")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    );
  const entry = (
    <FieldInput
      field={{
        ...field,
        label,
        required: false,
        readOnly: false,
        dataType: ENTRY_TYPES[field.dataType] ?? field.dataType,
      }}
      id={id}
      hideLabel
      value={value as FieldValue}
      users={users.map((user) => ({ ...user, email: "" }))}
      onChange={onChange}
    />
  );
  if (!relative || field.dataType !== "date") return entry;
  const day = relativeDayName(value);
  return (
    <>
      <select
        aria-label={t("criteria.dayChoice", { label })}
        className={controlClass}
        value={day ?? ""}
        onChange={(event) =>
          onChange(
            event.target.value
              ? relativeDay(event.target.value as (typeof RELATIVE_DAYS)[number])
              : null,
          )
        }
      >
        <option value="">{t("criteria.date")}</option>
        {RELATIVE_DAYS.map((name) => (
          <option key={name} value={name}>
            {t(`criteria.days.${name}` as MessageKey)}
          </option>
        ))}
      </select>
      {day ? null : entry}
    </>
  );
}
