import { AppError, ValidationError } from "../errors";
import { CsvError, decodeText, parseCsv } from "./csv";
import type { SourceTable } from "./source-table";
import {
  type Charset,
  type CsvDelimiter,
  type ImportFileKind,
  type TransferLimits,
  type TransferModule,
  VCF_MODULES,
} from "./types";
import { readVcf } from "./vcf-read";
import { readXlsx } from "./xlsx-read";

export interface ReadFile extends SourceTable {
  kind: ImportFileKind;
  delimiter?: CsvDelimiter;
  sheets?: string[];
  sheet?: string;
  /** The field of each column, where the file itself says it. */
  mapping?: (string | null)[];
}

const PACKED = [0x50, 0x4b, 0x03, 0x04];
const isPacked = (bytes: Uint8Array) => PACKED.every((byte, index) => bytes[index] === byte);

/** The kind follows from the name; a spreadsheet that was only renamed is still one. */
function kindOf(module: TransferModule, name: string, bytes: Uint8Array): ImportFileKind {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (isPacked(bytes) || extension === "xlsx" || extension === "xls") return "xlsx";
  if (extension === "vcf") {
    if (VCF_MODULES.includes(module)) return "vcf";
    throw new AppError("unsupported_file", "Contact files are for people only.");
  }
  return "csv";
}

/** A cell of spaces alone is an empty one, as in a spreadsheet; nothing later has to know. */
export const withoutBlank = (text: string): string => (text.trim() ? text : "");

/** Reads an uploaded file into rows. Every reader stops at the limits instead of cutting off. */
export async function readSourceFile(...args: Parameters<typeof readFile>): Promise<ReadFile> {
  const file = await readFile(...args);
  return { ...file, rows: file.rows.map((row) => row.map(withoutBlank)) };
}

async function readFile(
  module: TransferModule,
  file: {
    name: string;
    bytes: Uint8Array;
    charset: Charset;
    delimiter?: CsvDelimiter;
    sheet?: string;
  },
  limits: TransferLimits,
  fields: readonly { apiName: string; label: string }[],
  allowVcf = true,
): Promise<ReadFile> {
  const kind = kindOf(module, file.name, file.bytes);
  if (kind === "vcf" && !allowVcf)
    throw new AppError("unsupported_file", "Choose a CSV or spreadsheet for the dependent list.");
  if (file.sheet !== undefined && kind !== "xlsx")
    throw new ValidationError({ sheet: ["Only a spreadsheet has sheets."] });
  if (kind === "xlsx")
    return {
      kind,
      ...(await readXlsx(
        file.bytes,
        {
          maxColumns: limits.columns,
          maxRows: limits.importRows,
          unpackedBytes: limits.unpackedBytes,
          characters: limits.characters,
        },
        file.sheet,
      )),
    };
  try {
    if (kind === "vcf") {
      const text = decodeText(file.bytes, file.charset);
      return { kind, ...(await readVcf(text, { maxRows: limits.importRows }, fields)) };
    }
    return {
      kind,
      ...parseCsv(file.bytes, {
        charset: file.charset,
        ...(file.delimiter ? { delimiter: file.delimiter } : {}),
        maxColumns: limits.columns,
        maxRows: limits.importRows,
      }),
    };
  } catch (error) {
    if (error instanceof CsvError)
      throw new AppError(
        error.code,
        error.line === undefined
          ? "The CSV file is invalid."
          : `The CSV file is invalid (line ${error.line}).`,
      );
    throw error;
  }
}
