"use client";

import type { FormatOptions } from "@crm/core/format";
import {
  type FieldDefinition,
  type FieldValue,
  isBlankRow,
  subformColumns,
  subformRows,
} from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePrintContent } from "@/lib/records/print-content";
import { FieldValueView } from "../detail/field-value";
import { EMPTY_FIELD_DISPLAY } from "../field-format";
import "@/components/parts.css";

const NUMBERS: ReadonlySet<string> = new Set(["integer", "double", "currency"]);

/** The rows of a subform on a record page and on paper. */
export function SubformTable({
  field,
  title,
  value,
  ownerNames,
  format,
  orgSlug,
}: {
  field: FieldDefinition;
  title: string;
  value: FieldValue;
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  orgSlug?: string;
}) {
  const t = useUiTranslations();
  const printing = usePrintContent();
  const rows = subformRows(value);
  if (!rows.length || (field.subform?.type === "standard" && rows.every(isBlankRow)))
    return <p className="detail-field-value">{EMPTY_FIELD_DISPLAY}</p>;
  const columns = subformColumns(field);
  return (
    <div className="line-items__scroll">
      <table className="line-items__table" aria-label={title}>
        <thead>
          {printing ? (
            <tr className="canvas-print-table-title">
              <th colSpan={columns.length + 1}>{title}</th>
            </tr>
          ) : null}
          <tr>
            <th className="subform__number">{t("recordUi.subform.number")}</th>
            {columns.map((column) => (
              <th
                key={column.apiName}
                className={NUMBERS.has(column.dataType) ? "line-items__num" : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id ?? index}>
              <td className="subform__number">{index + 1}</td>
              {columns.map((column) => (
                <td
                  key={column.apiName}
                  className={NUMBERS.has(column.dataType) ? "line-items__num" : undefined}
                >
                  <FieldValueView
                    field={column}
                    value={(row[column.apiName] ?? null) as FieldValue}
                    ownerNames={ownerNames}
                    format={format}
                    orgSlug={orgSlug}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
