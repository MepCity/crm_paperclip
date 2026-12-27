"use client";

import type { CanvasView } from "@crm/core/canvas/model";
import { canvasState } from "@crm/core/canvas/rules";
import type { FormatOptions } from "@crm/core/format";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { useMemo } from "react";
import { isFieldValueEmpty } from "@/components/records/field-format";
import { CellValue } from "@/components/records/list/cell-value";
import {
  RecordTableFooter,
  type RecordTableFooterProps,
} from "@/components/records/list/record-table-footer";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useCurrentUserId } from "@/lib/preferences";
import { recordFormat } from "@/lib/records/record-format";
import { CanvasList, type CanvasRow, firstField } from "../render/list-view";
import { CanvasField, CanvasPortrait } from "../render/pieces";
import { fixedStore } from "../render/store";
import "./list-presentation.css";

const preparedTextSizes: Readonly<Partial<Record<number, string>>> = {
  12: "var(--text-canvas-subtitle)",
  13: "var(--text-canvas-status)",
  14: "var(--text-canvas-small-name)",
  17: "var(--text-canvas-name)",
};

export interface CanvasListViewProps {
  label: string;
  design: CanvasView;
  /** Every field of the module this person may see, in their language. */
  fields: readonly FieldDefinition[];
  records: readonly RecordData[];
  /** The field that names a record and opens it. */
  linkField: string;
  recordHref: (id: string) => string;
  selectedIds: readonly string[];
  onSelectedIdsChange: (ids: string[]) => void;
  ownerNames: Readonly<Record<string, string>>;
  format: FormatOptions;
  emptyMessage: string;
  footer: RecordTableFooterProps | null;
  hideSelection?: boolean;
}

/** The page of the list, each record drawn by the design. */
export function CanvasListView({
  label,
  design,
  fields,
  records,
  linkField,
  recordHref,
  selectedIds,
  onSelectedIdsChange,
  ownerNames,
  format,
  emptyMessage,
  footer,
  hideSelection = false,
}: CanvasListViewProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const userId = useCurrentUserId() ?? "";
  const { definition, prepared } = design;
  const store = useMemo(() => fixedStore(definition), [definition]);
  const byName = useMemo(() => new Map(fields.map((field) => [field.apiName, field])), [fields]);
  // A design without the name still needs a way into its records.
  const openField = useMemo(() => {
    const placed = Object.values(definition.nodes).flatMap((part) =>
      part.type === "field" ? [part.field] : [],
    );
    return placed.includes(linkField)
      ? linkField
      : placed.find((name) => byName.get(name)?.dataType === "text");
  }, [definition, byName, linkField]);
  const rows = useMemo(() => {
    const now = new Date();
    return records.map((record): CanvasRow => {
      const given = record.fields[linkField];
      const name = (typeof given === "string" && given.trim()) || record.id;
      const own = recordFormat(format, record.fields);
      return {
        id: record.id,
        label: name,
        state: canvasState(definition, record, { userId, now, timeZone: format.timeZone }, byName),
        parts: {
          field: (part) => {
            const field = byName.get(part.field);
            if (!field) return null;
            const value = record.fields[part.field] ?? null;
            const empty = isFieldValueEmpty(field, value);
            // A label or an icon with nothing behind it looks like a mistake.
            const dash = empty && (part.icon !== undefined || part.label !== "none");
            return (
              <CanvasField
                part={part}
                label={field.label}
                language={language}
                empty={empty}
                textSize={prepared ? preparedTextSizes[part.valueStyle?.fontSize ?? 0] : undefined}
              >
                {dash && field.dataType !== "boolean" ? (
                  "—"
                ) : (
                  <CellValue
                    field={field}
                    value={value}
                    ownerNames={ownerNames}
                    format={own}
                    href={part.field === openField ? recordHref(record.id) : undefined}
                  />
                )}
              </CanvasField>
            );
          },
          button: () => null,
          image: (part) => (
            <CanvasPortrait
              name={part.image === "owner" ? (ownerNames[String(record.fields.Owner)] ?? "") : name}
              size={part.size}
              round={part.round}
            />
          ),
        },
      };
    });
  }, [
    records,
    definition,
    prepared,
    byName,
    linkField,
    openField,
    recordHref,
    ownerNames,
    format,
    language,
    userId,
  ]);
  const selected = new Set(selectedIds);
  const all = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const selectAll = (
    <Checkbox
      hideLabel
      label={t("canvas.menu.selectAll")}
      isSelected={all}
      isIndeterminate={!all && rows.some((row) => selected.has(row.id))}
      onChange={(checked) => onSelectedIdsChange(checked ? rows.map((row) => row.id) : [])}
    />
  );
  return (
    <section
      aria-label={label}
      data-part="canvas-list"
      data-prepared-list={design.prepared ? design.listStyle : undefined}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      {rows.length ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <CanvasList
            store={store}
            rows={rows}
            language={language}
            listStyle={design.listStyle ?? "custom"}
            label={label}
            isSelected={(id) => selected.has(id)}
            selectAll={hideSelection ? undefined : selectAll}
            select={
              hideSelection
                ? undefined
                : (row) => (
                    <Checkbox
                      hideLabel
                      label={t("records.list.selectRow", { text: row.label })}
                      isSelected={selected.has(row.id)}
                      onChange={(checked) =>
                        onSelectedIdsChange(
                          checked
                            ? [...selectedIds, row.id]
                            : selectedIds.filter((id) => id !== row.id),
                        )
                      }
                    />
                  )
            }
            columnLabel={(column) =>
              byName.get(firstField(definition.nodes, column) ?? "")?.label ?? ""
            }
          />
        </div>
      ) : (
        <p className="flex-1 p-6 text-center text-sm text-text-empty">{emptyMessage}</p>
      )}
      {footer && <RecordTableFooter {...footer} />}
    </section>
  );
}
