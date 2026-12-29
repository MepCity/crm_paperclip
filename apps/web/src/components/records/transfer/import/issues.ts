import { type FormatOptions, numberSeparators } from "@crm/core/format";
import { serializeExactCsv } from "@crm/core/transfer/csv";
import { NUMBER_CELL, REASON_END, uniqueHeaders } from "@crm/core/transfer/source-table";
import { IMPORT_FILE_LIMITS } from "@crm/core/transfer/types";
import { fitsXlsx, serializeXlsx, sourceCell, XLSX_MIME } from "@crm/core/transfer/xlsx";
import { english, type MessageKey } from "@/i18n/catalogs";
import {
  codeMessage,
  type ImportJob,
  type ImportRowResult,
  type RefusedRows,
  reasonMessage,
  type Translate,
} from "./types";

/** Rows of the result view shown at first and added by each "show more". */
export const ISSUE_PAGE_SIZE = 50;

export type IssueRow = ImportRowResult & { outcome: "error" | "skipped" | "warning" };

/** Every skipped, failed or warned row, in file order. */
export function issueRows(job: ImportJob): IssueRow[] {
  return job.rows.filter(
    (row): row is IssueRow =>
      row.outcome === "error" || row.outcome === "skipped" || row.outcome === "warning",
  );
}

/**
 * Status as shown to people. An import that wrote rows and only left optional values empty is a
 * success with warnings; "with errors" is kept for runs where a row failed.
 */
export function displayStatus(
  job: Pick<ImportJob, "status" | "counts">,
): ImportJob["status"] | "completed_with_warnings" {
  return job.status === "completed_with_errors" &&
    job.counts.errors === 0 &&
    (job.counts.warnings ?? 0) > 0
    ? "completed_with_warnings"
    : job.status;
}

const OUTCOME_LABELS = {
  error: "records.transfer.outcomeError",
  skipped: "records.transfer.outcomeSkipped",
  warning: "records.transfer.outcomeWarning",
} as const satisfies Record<IssueRow["outcome"], MessageKey>;

export function issueMessage(row: ImportRowResult, t: Translate, full = false): string {
  if (row.code === "number_too_large") return t("serverErrors.messages.numberTooLarge");
  if (row.code === "tax_rate_mismatch")
    return t("records.transfer.taxRateMismatch", {
      value: row.value ?? "",
      rate: row.systemRate ?? 0,
    });
  if (row.code === "tax_not_found")
    return t("records.transfer.taxNotFound", { value: row.value ?? "" });
  if (row.message) return row.message;
  if (full && row.code && Object.hasOwn(english.records.transfer.reasons, row.code))
    return reasonMessage(row.code, t);
  return codeMessage(row.code, t) ?? (full ? reasonMessage(row.code, t) : (row.code ?? ""));
}

export function issueLocation(row: ImportRowResult, t: Translate): string {
  if (!row.fileName) return String(row.row);
  return row.parentRow === undefined
    ? t("records.transfer.issueLocation", { file: row.fileName, row: row.row })
    : t("records.transfer.issueLocationWithParent", {
        file: row.fileName,
        row: row.row,
        parent: row.parentRow,
      });
}

/** Spreadsheet programs run a cell that starts with one of these as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * CSV of the warnings, skipped and failed rows: row number, kind, field and message only. No
 * cell of the uploaded file is repeated. A byte order mark lets Excel read UTF-8.
 */
export function issuesCsv(job: ImportJob, t: Translate): string {
  const header = [
    t("records.transfer.colRow"),
    t("records.transfer.colType"),
    t("records.transfer.colFieldName"),
    t("records.transfer.colReason"),
  ];
  const lines = issueRows(job).map((row) =>
    [
      issueLocation(row, t),
      t(OUTCOME_LABELS[row.outcome]),
      row.fieldLabel ?? row.field ?? "",
      issueMessage(row, t),
    ]
      .map(csvCell)
      .join(","),
  );
  return `﻿${[header.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`;
}

/** The rows an import did not take, each with its reasons in a last column. */
export function refusedRowsTable(
  refused: RefusedRows,
  job: ImportJob,
  t: Translate,
): { headers: string[]; rows: RefusedRows["rows"] } {
  const reasons = new Map<number, string>();
  for (const row of issueRows(job))
    if (row.outcome !== "warning" && (!row.fileName || row.parentRow !== undefined)) {
      const message = issueMessage(row, t);
      const why = row.fileName ? `${issueLocation(row, t)} — ${message}` : message;
      const field = row.fieldLabel ?? row.field;
      reasons.set(row.parentRow ?? row.row, field ? `${why} (${field})` : why);
    }
  return {
    headers: uniqueHeaders([...refused.headers, t("records.transfer.refusedReason")]),
    rows: refused.rows.map((entry) => ({
      ...entry,
      cells: [...entry.cells, `${reasons.get(entry.row) ?? ""}${REASON_END}`],
    })),
  };
}

/** The file of these rows, which can be uploaded again as it is. */
export function refusedRowsFile(
  refused: RefusedRows,
  job: ImportJob,
  t: Translate,
  format: FormatOptions,
): { name: string; type: string; body: Uint8Array<ArrayBuffer> } {
  const { headers, rows } = refusedRowsTable(refused, job, t);
  const table = [
    { cells: headers, bold: true },
    ...rows.map(({ cells, kinds }) => ({
      cells: cells.map((text, column) => sourceCell(text, kinds?.[column])),
    })),
  ];
  const name = `${fileBase(job)}-${t("records.transfer.refusedSuffix")}`;
  // A spreadsheet keeps every value as it was, which a CSV file cannot promise. Only what no cell
  // can hold, or what makes too large a spreadsheet, leaves the CSV file as the one to upload.
  if (fitsXlsx(table)) {
    const body = new Uint8Array(serializeXlsx(t("records.transfer.refusedSheet"), table));
    if (body.length <= IMPORT_FILE_LIMITS.fileBytes)
      return { name: `${name}.xlsx`, type: XLSX_MIME, body };
  }
  // A date keeps its seconds with the year first, which every import reads; of a number only the
  // decimal sign is the person's own.
  const { decimal } = numberSeparators(format);
  const csv = serializeExactCsv(
    headers,
    rows.map(({ cells, kinds }) =>
      cells.map((text, column) =>
        kinds?.[column] === NUMBER_CELL ? text.replace(".", decimal) : text,
      ),
    ),
  );
  const body = new TextEncoder().encode(`\ufeff${csv}`);
  return { name: `${name}.csv`, type: "text/csv;charset=utf-8", body };
}

/** The name of the imported file without its ending, safe for a new file. */
export function fileBase(job: ImportJob): string {
  return (
    job.fileName
      .replace(/\.(csv|xlsx|vcf)$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\p{Cc}/gu, "_") || "import"
  );
}
export const issuesFileName = (job: ImportJob): string => `${fileBase(job)}-issues.csv`;

/** Hands a CSV to the browser as a download. */
export function downloadCsv(fileName: string, body: string): void {
  downloadFile(fileName, new Blob([body], { type: "text/csv;charset=utf-8" }));
}

export function downloadFile(fileName: string, body: Blob): void {
  const url = URL.createObjectURL(body);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
