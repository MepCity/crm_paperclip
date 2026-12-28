"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format-context";
import { LineItemEditor } from "./line-item-editor";
import {
  DISCOUNT_FIRST_FIELDS,
  DOCUMENT_OF,
  emptyRow,
  type HeaderState,
  headerFromValues,
  headerToValues,
  isEmptyLine,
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
  labels?: Readonly<Record<string, string>>;
  values: Readonly<Record<string, unknown>>;
  /** The stored baseline. Standalone editors use their starting values; new documents pass null. */
  previous?: Readonly<Record<string, unknown>> | null;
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
  labels,
  values,
  previous = values,
  disabled,
  errors,
  onChange,
  document,
}: LineItemsFieldProps) {
  const format = useFormat();
  const { taxes, state: taxesState, reload: reloadTaxes } = useOrganisationTaxes();
  const [rows, setRows] = useState<LineRow[]>(() => {
    const existing = rowsFromValue(values[field], format, previous?.[field]);
    return existing.length ? existing : [emptyRow()];
  });
  const [header, setHeader] = useState<HeaderState>(() =>
    headerFromValues(values, format, previous ?? undefined),
  );
  const writeRows = (next: LineRow[]) => {
    setRows(next);
    const active = next.filter((row) => !isEmptyLine(row));
    const previousRows = rows.filter((row) => !isEmptyLine(row));
    if (
      active.length === previousRows.length &&
      active.every((row, index) => row === previousRows[index])
    )
      return;
    onChange({ [field]: rowsToValue(active, format, taxes) });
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
  const activeIndices = rows.flatMap((row, index) => (isEmptyLine(row) ? [] : [index]));
  for (const [key, message] of Object.entries(errors)) {
    if (key === field) mapped[""] = message;
    else if (key.startsWith(`${field}[`)) {
      const parts = /^\[(\d+)\](.*)$/.exec(key.slice(field.length));
      if (!parts) continue;
      const index = activeIndices[Number(parts[1])];
      if (index !== undefined) mapped[`[${index}]${parts[2]}`] = message;
    } else if (["Discount", "Discount_Percentage", "Header_Tax", "Adjustment"].includes(key))
      mapped[key] = message;
  }
  return (
    <LineItemEditor
      module={DOCUMENT_OF[field]}
      title={title}
      labels={labels}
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
