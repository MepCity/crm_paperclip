// biome-ignore-all lint/a11y/noRedundantRoles: The phone layout uses flex rows, which can otherwise lose table semantics.
"use client";

import type { FormatOptions } from "@crm/core/format";
import {
  type FieldDefinition,
  isSystemGiven,
  type ListResult,
  type ModuleApiName,
  type RecordData,
} from "@crm/core/records";
import { offeredField } from "@crm/core/records/field-dependencies";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { useRecordConflict } from "@/components/records/conflict/use-record-conflict";
import { InlineFieldEditor } from "@/components/records/detail/inline-field-editor";
import { createsActivities } from "@/components/records/detail/record-call-context";
import type { OwnerOption } from "@/components/records/form/field-input";
import {
  ListActivityBadge,
  type ListActivitySummary,
} from "@/components/records/list/activity-ribbon";
import { CellValue } from "@/components/records/list/cell-value";
import {
  RecordTableFooter,
  type RecordTableFooterProps,
} from "@/components/records/list/record-table-footer";
import { PhoneCallButton } from "@/components/records/phone-call-button";
import { RowActionsMenu } from "@/components/records/row-actions-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { recordAllows, useModulePermission } from "@/lib/access";
import { useModule, useUpdateRecord } from "@/lib/api/client/hooks";
import { isPhoneLayout } from "@/lib/preferences";
import { recordFormat } from "@/lib/records/record-format";

export interface SheetViewProps {
  module: ModuleApiName;
  /** Accessible name of the grid. */
  label: string;
  columns: readonly FieldDefinition[];
  activitySummaries?: ListResult["activitySummaries"];
  activityHref?: (activity: ListActivitySummary) => string;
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
  /** Ticked rows for the mass actions. */
  selection: { ids: readonly string[]; onChange: (ids: string[]) => void };
  /** Column management at the right end of the header. */
  settings?: ReactNode;
  /** The button that floats over the lower corner; absent for readers who may not create. */
  create?: { label: string; href?: string; onPress?: () => void };
}

type Cell = { row: number; column: number };
const STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/**
 * The page of the list as a grid: arrow keys walk the cells, a double click, Enter or F2 opens the
 * one that is focused in place. It is saved on its own when it is left; Escape keeps the old value.
 */
export function SheetView({
  module,
  label,
  columns,
  activitySummaries,
  activityHref,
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
  selection,
  settings,
  create,
}: SheetViewProps) {
  const t = useUiTranslations();
  const mayEdit = useModulePermission(module, "edit");
  const update = useUpdateRecord(module);
  const conflict = useRecordConflict();
  const metadata = useModule(module).data;
  const grid = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<Cell>({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ id: string; field: string } | null>(null);
  const opened = useRef(editing);
  opened.current = editing;
  const calls = createsActivities(module);
  const here = records.map((record) => record.id);
  const ticked = here.filter((id) => selection.ids.includes(id));
  // Another page or column set can be smaller than the one that was left.
  const current = {
    row: Math.min(active.row, Math.max(records.length - 1, 0)),
    column: Math.min(active.column, Math.max(columns.length - 1, 0)),
  };
  const editable = (record: RecordData, field: FieldDefinition) =>
    mayEdit && recordAllows(record.$access, "edit") && !field.readOnly && inlineEditable(field);

  const nameOf = (record: RecordData) => {
    const value = record.fields[linkField];
    return (typeof value === "string" && value.trim()) || record.id;
  };

  function focusCell(cell: Cell) {
    setActive(cell);
    grid.current
      ?.querySelector<HTMLElement>(`[data-sheet-cell="${cell.row}:${cell.column}"]`)
      ?.focus();
  }
  function stopEditing(cell: Cell) {
    setEditing(null);
    // The cell takes the focus back after the editor has gone, unless a click moved it elsewhere.
    requestAnimationFrame(() => {
      const { activeElement } = document;
      if (!activeElement || activeElement === document.body) focusCell(cell);
    });
  }
  const nameColumn = columns.findIndex((field) => field.apiName === linkField);
  function onKeyDown(event: KeyboardEvent, cell: Cell, edit: (() => void) | undefined) {
    if (event.target !== event.currentTarget) return;
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      const order = columns.map((_, index) => index);
      if (step[1] && nameColumn > 0 && isPhoneLayout()) {
        order.splice(nameColumn, 1);
        order.unshift(nameColumn);
      }
      const next = Math.min(Math.max(order.indexOf(cell.column) + step[1], 0), columns.length - 1);
      focusCell({
        row: Math.min(Math.max(cell.row + step[0], 0), records.length - 1),
        column: order[next] ?? cell.column,
      });
    } else if (edit && (event.key === "Enter" || event.key === "F2")) {
      event.preventDefault();
      edit();
    }
  }

  return (
    <div
      data-part="sheet"
      className="relative flex max-h-full min-h-0 max-w-full flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <table
          ref={grid}
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table with cells to edit is an ARIA grid
          role="grid"
          data-phone-column-order
          aria-label={label}
          className="sheet-grid w-max min-w-full border-separate border-spacing-0 text-md text-text"
        >
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col" data-part="badge" className="sheet-badge">
                <span className="sr-only">{t("recordUi.list.badges")}</span>
              </th>
              <th role="columnheader" scope="col" data-list-leading className="sheet-selection">
                <div className="flex justify-end">
                  <Checkbox
                    hideLabel
                    label={t("records.list.selectAllRows")}
                    isSelected={here.length > 0 && ticked.length === here.length}
                    isIndeterminate={ticked.length > 0 && ticked.length < here.length}
                    isDisabled={here.length === 0}
                    onChange={(on) => selection.onChange(on ? here : [])}
                  />
                </div>
              </th>
              {columns.map((field) => (
                <th
                  key={field.apiName}
                  role="columnheader"
                  scope="col"
                  data-list-open-column={field.apiName === linkField || undefined}
                  className="sheet-field text-left font-semibold"
                >
                  {field.apiName === linkField ? linkFieldLabel : field.label}
                </th>
              ))}
              {settings ? (
                <th role="columnheader" scope="col" className="sticky right-0 w-10 px-1">
                  <span className="sr-only">{t("modules.workqueue.settings")}</span>
                  {settings}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {records.map((record, row) => (
              <tr key={record.id} role="row" className="group/row">
                <td role="cell" data-part="badge" className="sheet-badge">
                  <ListActivityBadge
                    summary={activitySummaries?.[record.id]}
                    format={format}
                    href={activityHref}
                    quickAction
                  />
                </td>
                <th
                  role="rowheader"
                  scope="row"
                  data-list-leading
                  className="sheet-selection font-normal"
                >
                  <span className="flex items-center justify-end gap-1">
                    <span
                      data-part="row-tools"
                      className="flex opacity-0 focus-within:opacity-100 group-hover/row:opacity-100"
                    >
                      <RowActionsMenu
                        module={module}
                        record={record}
                        label={t("recordUi.list.recordActions")}
                        recordHref={recordHref(record.id)}
                      />
                    </span>
                    <span
                      data-part="row-tick"
                      className={
                        selection.ids.includes(record.id)
                          ? ""
                          : "opacity-0 focus-within:opacity-100 group-hover/row:opacity-100"
                      }
                    >
                      <Checkbox
                        hideLabel
                        label={t("records.list.selectRow", { text: nameOf(record) })}
                        isSelected={selection.ids.includes(record.id)}
                        onChange={(on) =>
                          selection.onChange(
                            on ? [...ticked, record.id] : ticked.filter((id) => id !== record.id),
                          )
                        }
                      />
                    </span>
                  </span>
                </th>
                {columns.map((field, column) => {
                  const cell = { row, column };
                  const value = record.fields[field.apiName] ?? null;
                  const canEdit = editable(record, field);
                  const fieldLocked = field.readOnly || !inlineEditable(field);
                  const hint = canEdit
                    ? t("records.sheet.editHint")
                    : fieldLocked
                      ? t(
                          field.custom && !isSystemGiven(field)
                            ? "records.sheet.companyField"
                            : "records.sheet.systemField",
                        )
                      : t("records.sheet.noEdit");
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
                      data-list-open-column={field.apiName === linkField || undefined}
                      data-sheet-cell={`${row}:${column}`}
                      tabIndex={row === current.row && column === current.column ? 0 : -1}
                      title={open ? undefined : hint}
                      className="sheet-field outline-none"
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
                          quiet
                          onSave={async (input, baseline) => {
                            try {
                              const saved = await conflict.save(
                                input,
                                baseline,
                                columns,
                                (changes, seen) =>
                                  update.mutateAsync({ id: record.id, input: changes, seen }),
                              );
                              if (!saved) return false;
                            } catch (failure) {
                              // The cell that could say so is already closed.
                              if (
                                opened.current?.id !== record.id ||
                                opened.current.field !== field.apiName
                              )
                                toast({
                                  variant: "danger",
                                  title: t("records.sheet.saveFailed", { field: field.label }),
                                  ...(failure instanceof Error ? { message: failure.message } : {}),
                                });
                              throw failure;
                            }
                          }}
                          onCancel={() => stopEditing(cell)}
                          onComplete={() => stopEditing(cell)}
                        />
                      ) : (
                        <div className="flex items-center justify-between gap-1">
                          <div className="max-h-(--size-list-line-height) min-w-0 truncate">
                            <CellValue
                              field={field}
                              value={value}
                              href={field.apiName === linkField ? recordHref(record.id) : undefined}
                              ownerNames={ownerNames}
                              format={recordFormat(format, record.fields)}
                            />
                          </div>
                          {calls && field.dataType === "phone" && value ? (
                            <PhoneCallButton module={module} record={record} />
                          ) : null}
                        </div>
                      )}
                    </td>
                  );
                })}
                {settings ? <td /> : null}
              </tr>
            ))}
          </tbody>
        </table>
        {records.length === 0 ? (
          <p className="p-6 text-center text-sm text-text-empty">{emptyMessage}</p>
        ) : null}
      </div>
      {create ? (
        <div className="absolute right-6 bottom-14 z-30 rounded-md shadow-lg">
          {create.href ? (
            <Link variant="primary" href={create.href}>
              <Icons.plus aria-hidden className="mr-1 size-4" />
              {create.label}
            </Link>
          ) : (
            <Button onPress={create.onPress}>
              <Icons.plus aria-hidden className="mr-1 size-4" />
              {create.label}
            </Button>
          )}
        </div>
      ) : null}
      {conflict.dialog}
      <RecordTableFooter {...footer} />
    </div>
  );
}
