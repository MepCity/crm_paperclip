"use client";

import type { QueryResult } from "@crm/core/queries";
import type { FieldValue } from "@crm/core/records";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { valueText } from "@/lib/records/value-text";
import type { Named } from "@/modules/automation-rules/types";

export type TestResult = QueryResult & { milliseconds: number };
/** The page draws this many; the count above says how many the query gave. */
const SHOWN = 200;

export function QueryResultTable({
  result: { columns, rows, more, milliseconds },
  users,
}: {
  result: TestResult;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const names = Object.fromEntries(users.map(({ id, name }) => [id, name]));
  const text = (value: FieldValue, { field }: (typeof columns)[number]) =>
    value === null
      ? ""
      : field && field.apiName !== "id"
        ? valueText(field, value, names, format)
        : String(value);
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm text-text-muted">
        {t(more ? "developer.queries.countMore" : "developer.queries.count", {
          count: rows.length,
          milliseconds,
        })}
        {rows.length > SHOWN && ` ${t("developer.queries.shown", { count: SHOWN })}`}
      </p>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map(({ key }) => (
                <TableHead key={key}>
                  <span className="font-mono">{key}</span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody columnCount={columns.length} emptyMessage={t("developer.queries.noRows")}>
            {rows.slice(0, SHOWN).map((row, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows of an answer never move
              <TableRow key={index}>
                {columns.map((column, at) => (
                  <TableCell key={column.key}>{text(row[at] ?? null, column)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
