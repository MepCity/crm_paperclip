"use client";

import {
  type FieldDefinition,
  type FieldValue,
  orderedFormulas,
  type SubformRow,
  shownRows,
  subformColumns,
  subformRows,
  withFormulas,
} from "@crm/core/records";
import { ArrowDown, ArrowUp, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { FieldValueView } from "../detail/field-value";
import { SubformFilesProvider } from "../files/record-files-context";
import { FieldInput, type FieldInputProps } from "../form/field-input";
import { normalizeFormValue } from "../form/form-model";
import { SelectRecordDialog } from "../form/select-record-dialog";
import "../line-items/line-items.css";
import "./subform.css";

const newRow = (): SubformRow => ({ id: crypto.randomUUID() });

/** The rows of a subform while a record is written. */
export function SubformField({
  field,
  title,
  value,
  onChange,
  errors,
  disabled = false,
  users,
  recordService,
  ownerNames,
  currencyPrefix,
  currency,
}: {
  field: FieldDefinition;
  title: string;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  /** Messages by `Field[row].Column`, where only rows that hold something are counted. */
  errors: Readonly<Record<string, string>>;
  disabled?: boolean;
  /** The values of the record, for its currency. */
  currency?: Readonly<Record<string, FieldValue | undefined>>;
} & Pick<FieldInputProps, "users" | "recordService" | "currencyPrefix"> & {
    ownerNames?: Readonly<Record<string, string>>;
  }) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const format = recordFormat(orgFormat, (currency ?? {}) as Record<string, FieldValue>);
  const { subform } = field;
  const standard = subform?.type !== "fixed";
  const [rows, setRows] = useState<readonly SubformRow[]>(() => {
    // A draft holds only the rows that were filled in; a fixed list always has all of them.
    if (!standard) return shownRows(field, value);
    const stored = subformRows(value).map((row) => (row.id ? row : { ...row, ...newRow() }));
    return stored.length ? stored : [newRow()];
  });
  const [adding, setAdding] = useState(false);
  const [cut, setCut] = useState(false);
  const columns = subformColumns(field);
  const formulas = useMemo(() => orderedFormulas(columns, "", () => {}), [columns]);
  const now = useMemo(() => Date.now(), []);
  const locked = disabled || field.readOnly;
  const max = subform?.maxRows ?? 0;
  const full = standard && rows.length >= max;
  const bulk = columns.find((column) => column.apiName === subform?.bulkAdd);

  const write = (next: readonly SubformRow[]) => {
    setCut(false);
    setRows(next);
    onChange(next as FieldValue);
  };
  const isBlank = (row: SubformRow) =>
    normalizeFormValue(field, [row] as unknown as FieldValue) === null;
  /** The service counts the rows it was sent. */
  const places = new Map(rows.filter((row) => !isBlank(row)).map((row, index) => [row.id, index]));
  const move = (from: number, to: number) => {
    const next = [...rows];
    next.splice(to, 0, ...next.splice(from, 1));
    write(next);
  };

  return (
    <SubformFilesProvider name={field.apiName}>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame */}
      <div className="subform" role="group" aria-label={title}>
        <p className="subform__title">
          {title}
          {field.required ? <span aria-hidden> *</span> : null}
        </p>
        {field.tooltip ? <p className="text-sm text-text-muted">{field.tooltip}</p> : null}
        <div className="line-items__scroll">
          <table className="line-items__table" aria-label={title}>
            <thead>
              <tr>
                <th className="subform__number">{t("recordUi.subform.number")}</th>
                {columns.map((column) => (
                  <th key={column.apiName} title={column.tooltip}>
                    {column.label}
                    {column.required ? <span aria-hidden> *</span> : null}
                  </th>
                ))}
                {standard && !locked ? (
                  <th className="line-items__col-actions" aria-hidden />
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const place = places.get(row.id);
                const worked = withFormulas(row, formulas, { now, timeZone: orgFormat.timeZone });
                const n = index + 1;
                return (
                  <tr key={row.id}>
                    <td className="subform__number">{n}</td>
                    {columns.map((column) => {
                      const name = column.apiName;
                      if (column.readOnly)
                        return (
                          <td key={name} className="subform__cell" data-type={column.dataType}>
                            <span className="subform__given">
                              <FieldValueView
                                field={column}
                                value={(worked[name] ?? null) as FieldValue}
                                ownerNames={ownerNames}
                                format={format}
                              />
                            </span>
                          </td>
                        );
                      return (
                        <td key={name} className="subform__cell" data-type={column.dataType}>
                          <FieldInput
                            id={`record-form-${field.apiName}-${row.id}-${name}`}
                            hideLabel
                            field={{
                              ...column,
                              label: t("recordUi.subform.cell", { field: column.label, n }),
                              // Asked for only once the row holds something.
                              required: false,
                            }}
                            value={(row[name] ?? null) as FieldValue}
                            onChange={(next) =>
                              write(
                                rows.map((other) =>
                                  other.id === row.id
                                    ? ({ ...other, [name]: next } as SubformRow)
                                    : other,
                                ),
                              )
                            }
                            errorMessage={
                              place === undefined
                                ? undefined
                                : errors[`${field.apiName}[${place}].${name}`]
                            }
                            disabled={locked}
                            users={users}
                            recordService={recordService}
                            lookupOwnerNames={ownerNames}
                            currencyPrefix={currencyPrefix}
                          />
                        </td>
                      );
                    })}
                    {standard && !locked ? (
                      <td className="line-items__col-actions">
                        <div className="subform__actions">
                          {subform?.reorder ? (
                            <>
                              <button
                                type="button"
                                className="subform__action"
                                aria-label={t("recordUi.subform.moveUp", { n })}
                                disabled={index === 0}
                                onClick={() => move(index, index - 1)}
                              >
                                <ArrowUp className="size-4" aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="subform__action"
                                aria-label={t("recordUi.subform.moveDown", { n })}
                                disabled={index === rows.length - 1}
                                onClick={() => move(index, index + 1)}
                              >
                                <ArrowDown className="size-4" aria-hidden />
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            className="subform__action"
                            aria-label={t("recordUi.subform.cloneRow", { n })}
                            disabled={full}
                            onClick={() =>
                              write([
                                ...rows.slice(0, index + 1),
                                { ...row, ...newRow() },
                                ...rows.slice(index + 1),
                              ])
                            }
                          >
                            <Copy className="size-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="subform__action"
                            aria-label={t("recordUi.subform.removeRow", { n })}
                            onClick={() => {
                              const next = rows.filter((other) => other.id !== row.id);
                              write(next.length ? next : [newRow()]);
                            }}
                          >
                            <Icons.close className="size-4" aria-hidden />
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {errors[field.apiName] ? (
          <p className="line-items__error" role="alert">
            {errors[field.apiName]}
          </p>
        ) : null}
        {standard && !locked ? (
          <div className="subform__footer">
            <button
              type="button"
              className="line-items__add"
              disabled={full}
              onClick={() => write([...rows, newRow()])}
            >
              <Icons.plus aria-hidden className="line-items__add-icon" />
              {t("recordUi.subform.addRow")}
            </button>
            {bulk ? (
              <button
                type="button"
                className="line-items__add"
                disabled={rows.filter((row) => !isBlank(row)).length >= max}
                onClick={() => setAdding(true)}
              >
                <Icons.plus aria-hidden className="line-items__add-icon" />
                {t("recordUi.subform.addMany", { field: bulk.label })}
              </button>
            ) : null}
            {full || cut ? (
              <span className="text-sm text-text-muted" role="status">
                {t("recordUi.subform.full", { max })}
              </span>
            ) : null}
          </div>
        ) : null}
        {adding && bulk?.lookup ? (
          <SelectRecordDialog
            module={bulk.lookup.module}
            selection="multiple"
            title={t("recordUi.subform.addMany", { field: bulk.label })}
            doneLabel={t("records.links.addConfirm")}
            recordService={recordService}
            ownerNames={ownerNames}
            onDone={(chosen) => {
              const kept = rows.filter((row) => !isBlank(row));
              const room = max - kept.length;
              write([
                ...kept,
                ...chosen
                  .slice(0, room)
                  .map((ref) => ({ ...newRow(), [bulk.apiName]: ref }) as SubformRow),
              ]);
              setCut(chosen.length > room);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : null}
      </div>
    </SubformFilesProvider>
  );
}
