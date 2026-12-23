"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, ModuleApiName, RecordData } from "@crm/core/records";
import { offeredField } from "@crm/core/records/field-dependencies";
import { type KeyboardEvent, useRef, useState } from "react";
import { InlineFieldEditor } from "@/components/records/detail/inline-field-editor";
import type { OwnerOption } from "@/components/records/form/field-input";
import { CellValue } from "@/components/records/list/cell-value";
import {
  RecordTableFooter,
  type RecordTableFooterProps,
} from "@/components/records/list/record-table-footer";
import { useUiTranslations } from "@/i18n/client-provider";
import { recordAllows, useModulePermission } from "@/lib/access";
import { useModule, useUpdateRecord } from "@/lib/api/client/hooks";
import { recordFormat } from "@/lib/records/record-format";

export interface SheetViewProps {
  module: ModuleApiName;
  /** Accessible name of the grid. */
  label: string;
  columns: readonly FieldDefinition[];
  records: readonly RecordData[];
  linkField: string;
  linkFieldLabel: string;
  recordHref: (id: string) => string;
  /** Fields the record page edits in place; the sheet offers the same ones. */
  inlineEditable: (field: FieldDefinition) => boolean;
  users: readonly OwnerOption[];
  ownerNames: Readonly<Record<string, string>>;
  format: FormatOptions;
  emptyMessage: string;
  footer: RecordTableFooterProps;
}

type Cell = { row: number; column: number };
const STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/**
 * The page of the list as a grid: arrow keys walk the cells, a double click, Enter or F2 edits the
 * one that is focused, and each cell is saved on its own.
 */
export function SheetView({
  module,
  label,
  columns,
  records,
  linkField,
  linkFieldLabel,
  recordHref,
  inlineEditable,
  users,
  ownerNames,
  format,
  emptyMessage,
  footer,
}: SheetViewProps) {
  const t = useUiTranslations();
  const mayEdit = useModulePermission(module, "edit");
  const update = useUpdateRecord(module);
  const metadata = useModule(module).data;
  const grid = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<Cell>({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ id: string; field: string } | null>(null);
  // Another page or column set can be smaller than the one that was left.
  const current = {
    row: Math.min(active.row, Math.max(records.length - 1, 0)),
    column: Math.min(active.column, Math.max(columns.length - 1, 0)),
  };
  const editable = (record: RecordData, field: FieldDefinition) =>
    mayEdit && recordAllows(record.$access, "edit") && !field.readOnly && inlineEditable(field);

  function focusCell(cell: Cell) {
    setActive(cell);
    grid.current
      ?.querySelector<HTMLElement>(`[data-sheet-cell="${cell.row}:${cell.column}"]`)
      ?.focus();
  }
  function stopEditing(cell: Cell) {
    setEditing(null);
    // The cell takes the focus back after the editor has gone.
    requestAnimationFrame(() => focusCell(cell));
  }
  function onKeyDown(event: KeyboardEvent, cell: Cell, edit: (() => void) | undefined) {
    if (event.target !== event.currentTarget) return;
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      focusCell({
        row: Math.min(Math.max(cell.row + step[0], 0), records.length - 1),
        column: Math.min(Math.max(cell.column + step[1], 0), columns.length - 1),
      });
    } else if (edit && (event.key === "Enter" || event.key === "F2")) {
      event.preventDefault();
      edit();
    }
  }

  return (
    <div
      data-part="sheet"
      className="flex max-h-full min-h-0 max-w-full flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <table
          ref={grid}
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table with cells to edit is an ARIA grid
          role="grid"
          aria-label={label}
          className="w-max min-w-full border-separate border-spacing-0 text-md text-text"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky top-0 left-0 z-20 w-12 border-r border-b border-panel-border bg-surface-hover p-2 text-center font-normal text-text-muted"
              >
                #
              </th>
              {columns.map((field) => (
                <th
                  key={field.apiName}
                  scope="col"
                  className="sticky top-0 z-10 w-[200px] min-w-[200px] border-r border-b border-panel-border bg-surface-hover p-2 text-left font-semibold"
                >
                  {field.apiName === linkField ? linkFieldLabel : field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.map((record, row) => (
              <tr key={record.id}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-r border-b border-panel-border bg-surface-hover p-2 text-center font-normal text-text-muted"
                >
                  {(footer.page - 1) * footer.pageSize + row + 1}
                </th>
                {columns.map((field, column) => {
                  const cell = { row, column };
                  const value = record.fields[field.apiName] ?? null;
                  const canEdit = editable(record, field);
                  const open = editing?.id === record.id && editing.field === field.apiName;
                  const edit = canEdit
                    ? () => setEditing({ id: record.id, field: field.apiName })
                    : undefined;
                  return (
                    <td
                      key={field.apiName}
                      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a cell of the ARIA grid
                      role="gridcell"
                      aria-readonly={!canEdit}
                      data-sheet-cell={`${row}:${column}`}
                      tabIndex={row === current.row && column === current.column ? 0 : -1}
                      title={canEdit && !open ? t("records.sheet.editHint") : undefined}
                      className="max-w-[320px] border-r border-b border-panel-border p-2 align-top outline-none focus:shadow-[inset_0_0_0_2px_var(--color-primary)] aria-readonly:bg-surface-hover/40"
                      onFocus={(event) => {
                        if (event.target === event.currentTarget) setActive(cell);
                      }}
                      onKeyDown={(event) => onKeyDown(event, cell, edit)}
                      onDoubleClick={open ? undefined : edit}
                    >
                      {open ? (
                        <InlineFieldEditor
                          field={offeredField(metadata?.fieldDependencies, field, record.fields)}
                          value={value}
                          users={users}
                          lookupOwnerNames={ownerNames}
                          onSave={async (input) => {
                            await update.mutateAsync({ id: record.id, input });
                          }}
                          onCancel={() => stopEditing(cell)}
                          onComplete={() => stopEditing(cell)}
                        />
                      ) : (
                        <CellValue
                          field={field}
                          value={value}
                          href={field.apiName === linkField ? recordHref(record.id) : undefined}
                          ownerNames={ownerNames}
                          format={recordFormat(format, record.fields)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {records.length === 0 ? (
          <p className="p-6 text-center text-sm text-text-empty">{emptyMessage}</p>
        ) : null}
      </div>
      <RecordTableFooter {...footer} />
    </div>
  );
}
