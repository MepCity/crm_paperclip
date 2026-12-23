"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

const cell = "px-4 py-3 align-top text-text";

/** The list of links or buttons of a module. */
export function ActionTable({
  columns,
  rows,
  empty,
  busy,
  onEdit,
  onDelete,
}: {
  columns: readonly string[];
  /** The first cell is the name of the row. */
  rows: readonly { id: string; name: string; cells: readonly ReactNode[] }[];
  empty?: string;
  busy: boolean;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="overflow-auto rounded-lg border border-border">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border bg-surface">
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-3 font-semibold text-text">
                {column}
              </th>
            ))}
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">{t("customActions.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-border last:border-0">
              <td className={`${cell} font-semibold`}>{row.name}</td>
              {row.cells.map((content, index) => (
                <td key={columns[index + 1]} className={cell}>
                  {content}
                </td>
              ))}
              <td className={cell}>
                <span className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("customActions.editNamed", { name: row.name })}
                    onPress={() => onEdit(row.id)}
                  >
                    {t("customActions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("customActions.deleteNamed", { name: row.name })}
                    onPress={() => onDelete(row.id)}
                  >
                    {t("customActions.delete")}
                  </Button>
                </span>
              </td>
            </tr>
          ))}
          {rows.length ? null : (
            <tr>
              <td
                colSpan={columns.length + 1}
                className="px-4 py-10 text-center text-sm text-text-muted"
              >
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
