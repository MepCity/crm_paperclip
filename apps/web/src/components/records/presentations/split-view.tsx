"use client";

import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import type { ReactNode } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import {
  RecordTableFooter,
  type RecordTableFooterProps,
} from "@/components/records/list/record-table-footer";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { recordFormat } from "@/lib/records/record-format";

/** Lines below the name; the rest of the view's columns are on the record itself. */
const DETAIL_LINES = 2;

export interface SplitViewProps {
  label: string;
  columns: readonly FieldDefinition[];
  records: readonly RecordData[];
  linkField: string;
  /** The open record; one that is not on this page opens the first of the page. */
  openId: string | null;
  onOpen: (id: string) => void;
  /** Draws the whole record beside the list. */
  renderRecord: (id: string) => ReactNode;
  selectedIds: readonly string[];
  onSelectedIdsChange: (ids: string[]) => void;
  ownerNames: Readonly<Record<string, string>>;
  format: FormatOptions;
  emptyMessage: string;
  footer: RecordTableFooterProps;
}

/** The page of the list on the left, the chosen record on the right. */
export function SplitView({
  label,
  columns,
  records,
  linkField,
  openId,
  onOpen,
  renderRecord,
  selectedIds,
  onSelectedIdsChange,
  ownerNames,
  format,
  emptyMessage,
  footer,
}: SplitViewProps) {
  const t = useUiTranslations();
  const open = records.find((record) => record.id === openId) ?? records[0];
  const lines = columns.filter((field) => field.apiName !== linkField).slice(0, DETAIL_LINES);
  const allSelected =
    records.length > 0 && records.every((record) => selectedIds.includes(record.id));
  return (
    <div className="flex min-h-0 flex-1 gap-3" data-part="split">
      <section
        aria-label={label}
        className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
      >
        {records.length ? (
          <div className="border-b border-panel-border px-3 py-2">
            <Checkbox
              label={t("records.list.selectAllRows")}
              isSelected={allSelected}
              onChange={(checked) =>
                onSelectedIdsChange(checked ? records.map((record) => record.id) : [])
              }
            />
          </div>
        ) : (
          <p className="p-6 text-center text-sm text-text-empty">{emptyMessage}</p>
        )}
        <ul className="min-h-0 flex-1 overflow-auto">
          {records.map((record) => {
            const value = record.fields[linkField];
            const name = (typeof value === "string" && value.trim()) || record.id;
            return (
              <li
                key={record.id}
                className="flex gap-3 border-b border-row-separator px-3 py-2 data-[open]:bg-surface-selected"
                data-open={record.id === open?.id || undefined}
              >
                <Checkbox
                  hideLabel
                  label={t("records.list.selectRow", { text: name })}
                  isSelected={selectedIds.includes(record.id)}
                  onChange={(checked) =>
                    onSelectedIdsChange(
                      checked
                        ? [...selectedIds, record.id]
                        : selectedIds.filter((id) => id !== record.id),
                    )
                  }
                />
                <div className="min-w-0 flex-1 text-sm">
                  <button
                    type="button"
                    className="block w-full truncate text-left text-md font-semibold text-text outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-focus-ring"
                    aria-current={record.id === open?.id || undefined}
                    onClick={() => onOpen(record.id)}
                  >
                    {name}
                  </button>
                  {lines.map((field) => (
                    <div key={field.apiName} className="truncate text-text-muted">
                      <CellValue
                        field={field}
                        value={record.fields[field.apiName] ?? null}
                        ownerNames={ownerNames}
                        format={recordFormat(format, record.fields)}
                      />
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        <RecordTableFooter {...footer} />
      </section>
      <div className="min-w-0 flex-1 overflow-hidden rounded-md border border-panel-border bg-bg">
        {open ? (
          <div key={open.id} className="h-full">
            {renderRecord(open.id)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
