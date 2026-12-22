"use client";

import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useId } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "./control-class";

export interface ValueUser {
  id: string;
  name: string;
}

/** One typed value for a field: choices for closed fields, the record form's own input otherwise. */
export function ValueInput({
  module,
  field,
  label,
  value,
  users,
  onChange,
}: {
  module: string;
  field: FieldDefinition;
  label: string;
  value: FieldValue;
  users: readonly ValueUser[];
  onChange: (value: FieldValue) => void;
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
            label: display.getPicklistOptionLabel(module, field.apiName, option),
          }))
        : field.dataType === "ownerlookup"
          ? users.map((user) => ({ id: user.id, label: user.name }))
          : null;
  if (options)
    return (
      <select
        aria-label={label}
        className={controlClass}
        value={value === null ? "" : String(value)}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === "" ? null : field.dataType === "boolean" ? next === "true" : next);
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
  return (
    <FieldInput
      field={{
        ...field,
        label,
        required: false,
        readOnly: false,
        dataType: field.dataType === "textarea" ? "text" : field.dataType,
      }}
      id={id}
      hideLabel
      value={value}
      onChange={onChange}
    />
  );
}
