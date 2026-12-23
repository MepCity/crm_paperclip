"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format-context";
import { LineItemEditor } from "./line-item-editor";
import {
  DISCOUNT_FIRST_FIELDS,
  DOCUMENT_OF,
  type HeaderState,
  headerFromValues,
  headerToValues,
  type LineRow,
  rowsFromValue,
  rowsToValue,
} from "./line-item-model";
import { type LinesDocument, useRulePrices } from "./use-rule-prices";
import { useOrganisationTaxes } from "./use-taxes";

export interface LineItemsFieldProps {
  /** Subform API name, e.g. `Quoted_Items`. */
  field: string;
  title: string;
  values: Readonly<Record<string, unknown>>;
  disabled?: boolean;
  /** Form errors keyed by field name; `Quoted_Items[0].Quantity` style keys are mapped. */
  errors: Readonly<Record<string, string>>;
  onChange: (writes: Record<string, unknown>) => void;
  /** Absent where the lines are not saved from, as in the draft of a wizard. */
  document?: LinesDocument;
}

/** Binds the editor to a record form: rows + header live locally, writes go to form values. */
export function LineItemsField({
  field,
  title,
  values,
  disabled,
  errors,
  onChange,
  document,
}: LineItemsFieldProps) {
  const format = useFormat();
  const { taxes, state: taxesState, reload: reloadTaxes } = useOrganisationTaxes();
  const [rows, setRows] = useState<LineRow[]>(() => rowsFromValue(values[field], format));
  const [header, setHeader] = useState<HeaderState>(() => headerFromValues(values, format));
  const writeRows = (next: LineRow[]) => {
    setRows(next);
    onChange({ [field]: rowsToValue(next, format, taxes) });
  };
  useRulePrices({
    module: DOCUMENT_OF[field],
    field,
    rows,
    taxes,
    document,
    version: values[field] === undefined ? values : { ...values, [field]: undefined },
    onRows: writeRows,
  });
  const mapped: Record<string, string> = {};
  for (const [key, message] of Object.entries(errors)) {
    if (key === field) mapped[""] = message;
    else if (key.startsWith(`${field}[`)) mapped[key.slice(field.length)] = message;
    else if (["Discount", "Discount_Percentage", "Header_Tax", "Adjustment"].includes(key))
      mapped[key] = message;
  }
  return (
    <LineItemEditor
      module={DOCUMENT_OF[field]}
      title={title}
      rows={rows}
      header={header}
      taxes={taxes}
      taxesState={taxesState}
      onReloadTaxes={reloadTaxes}
      discountFirst={DISCOUNT_FIRST_FIELDS.includes(field)}
      disabled={disabled}
      errors={mapped}
      onRowsChange={writeRows}
      onHeaderChange={(next) => {
        setHeader(next);
        onChange(headerToValues(next, format));
      }}
    />
  );
}
