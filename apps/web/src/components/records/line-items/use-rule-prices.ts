"use client";

import type { RecordInput } from "@crm/core/records";
import type { TaxDefinition } from "@crm/core/records/tax";
import { useEffect, useRef } from "react";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import {
  type LineRow,
  lineDiscount,
  lineNumber,
  rowsToValue,
  withRulePrices,
} from "./line-item-model";

/** The document around the lines, as saving it now would send it. */
export interface LinesDocument {
  id?: string | undefined;
  cloneFrom?: string | undefined;
  /** Everything but the lines. */
  input: () => RecordInput;
}

const PAUSE_MS = 300;

/**
 * Asks the service what the price rules make of the lines while they are filled in, so the form
 * shows what saving will store. A document that no active rule is for asks once.
 */
export function useRulePrices({
  module,
  field,
  rows,
  taxes,
  document,
  version,
  onRows,
}: {
  module: string | undefined;
  field: string;
  rows: readonly LineRow[];
  taxes: readonly TaxDefinition[];
  document: LinesDocument | undefined;
  /** Changes with the values of the document that conditions may ask about. */
  version: unknown;
  onRows: (rows: LineRow[]) => void;
}): void {
  const service = useOptionalClientRecordService();
  const format = useFormat();
  const latest = useRef({ rows, onRows, document });
  latest.current = { rows, onRows, document };
  const unused = useRef(false);
  const answered = useRef("");
  const ready = rows.filter(
    (row) =>
      row.product &&
      (lineNumber(row, "quantity", format) ?? 0) > 0 &&
      !Number.isNaN(lineNumber(row, "listPrice", format)) &&
      !Number.isNaN(lineDiscount(row, format)),
  );
  const asks = Boolean(document && module && service?.previewLines && ready.length);
  const lines = asks ? rowsToValue(ready, format, taxes) : [];
  const key = asks ? JSON.stringify([lines, version]) : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the lines and the document
  useEffect(() => {
    if (!key || unused.current || key === answered.current) return;
    let current = true;
    const timer = setTimeout(async () => {
      const { document: around } = latest.current;
      if (!service?.previewLines || !module || !around) return;
      const answer = await service
        .previewLines(module, {
          id: around.id,
          cloneFrom: around.cloneFrom,
          input: { ...around.input(), [field]: lines as never },
        })
        // Something is still missing or wrong; saving says what.
        .catch(() => null);
      if (!current || !answer) return;
      if (!answer.rules) {
        unused.current = true;
        return;
      }
      const next = withRulePrices(latest.current.rows, ready, answer, format);
      const known = new Set(ready.map((row) => row.key));
      answered.current = JSON.stringify([
        rowsToValue(
          next.filter((row) => known.has(row.key)),
          format,
          taxes,
        ),
        version,
      ]);
      if (next.some((row, index) => row !== latest.current.rows[index]))
        latest.current.onRows(next);
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, service]);
}
