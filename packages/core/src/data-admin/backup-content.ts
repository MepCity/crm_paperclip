import { once } from "node:events";
import { stat } from "node:fs/promises";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { apiUsageNoticesForBackup } from "../api-usage/notices";
import { BlobNotFoundError, type BlobStore } from "../attachments/blob-store";
import { openRecordFile } from "../attachments/record-files";
import { canvasForBackup } from "../canvas/backup";
import { NotFoundError } from "../errors";
import { exportPathFinders } from "../path-finder/configuration";
import type { FieldDefinition, RecordService, RecordViewReader } from "../records/contract";
import { isFileField, recordFiles } from "../records/files";
import {
  storedAttachmentFiles,
  storedLinkRows,
  storedModuleNames,
} from "../records/fixture/stored-content";
import { isJsonObject } from "../records/json";
import { shownRows, subformRows } from "../records/subform";
import type { OrgContext } from "../tenancy/types";
import { serializeRow } from "../transfer/csv";
import { type CsvOutput, type ExportContext, writeRecordsCsv } from "../transfer/export";
import { exportableFields, OPTION_SEPARATOR } from "../transfer/mapping";
import type { TransferModule } from "../transfer/types";
import { ZipWriter } from "./zip-writer";

export interface BackupPart {
  file: string;
  kind: "data" | "files";
  bytes: number;
}
export interface BackupResult {
  parts: BackupPart[];
  recordCount: number;
  fileCount: number;
  missingFiles: number;
}

/** A part is closed before the content that would make it larger. */
export const PART_BYTES = 1_000_000_000;
const TEXT_BLOCK = 64 * 1024;
const NO_LIMITS = { exportRows: Number.POSITIVE_INFINITY, selectedIds: 0 };

/** The parts of one kind, one after the other. */
class PartSeries {
  private current: ZipWriter | undefined;
  private file = "";
  readonly parts: BackupPart[] = [];

  constructor(
    private readonly directory: string,
    private readonly kind: BackupPart["kind"],
    private readonly partBytes: number,
    private readonly at: Date,
    private readonly signal: AbortSignal | undefined,
  ) {}

  async add(name: string, content: AsyncIterable<Uint8Array>, size = 0): Promise<void> {
    if (this.current?.count && this.current.bytes + size > this.partBytes) await this.close();
    if (!this.current) {
      this.file = `${this.kind}-${this.parts.length + 1}.zip`;
      this.current = await ZipWriter.create(path.join(this.directory, this.file), this.at);
    }
    await this.current.add(name, content, this.signal);
  }

  async close(): Promise<void> {
    const writer = this.current;
    if (!writer) return;
    this.current = undefined;
    await writer.finish();
    const { size } = await stat(path.join(this.directory, this.file));
    this.parts.push({ file: this.file, kind: this.kind, bytes: size });
  }

  async abort(): Promise<void> {
    await this.current?.abort();
  }
}

/** Turns what `write` hands over into one CSV entry, without ever holding the whole text. */
async function addCsv(
  series: PartSeries,
  name: string,
  write: (output: CsvOutput) => Promise<void>,
): Promise<void> {
  const stream = new PassThrough();
  const added = series.add(`Data/${name}.csv`, stream);
  // Also ends the wait for a reader that is gone, for example because the disk is full.
  const stopped = added.then(() => Promise.reject(new Error("The archive entry ended early.")));
  stopped.catch(() => undefined);
  // The mark tells spreadsheets that the text is UTF-8.
  let block: string[] = ["\ufeff"];
  let length = 0;
  const flush = async () => {
    const text = block.join("");
    block = [];
    length = 0;
    if (text && !stream.write(text)) await Promise.race([once(stream, "drain"), stopped]);
  };
  try {
    await write((text) => {
      block.push(text);
      length += text.length;
      return length < TEXT_BLOCK ? undefined : flush();
    });
    await flush();
    stream.end();
  } catch (error) {
    stream.destroy(error as Error);
    await added.catch(() => undefined);
    throw error;
  }
  await added;
}

/** A name that is safe inside an archive on every system; the id in front keeps it unique. */
export function archiveFileName(id: string, name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what goes.
  const safe = name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_").trim();
  const extension = path.extname(safe).slice(0, 20);
  return `${id}_${safe.slice(0, safe.length - extension.length).slice(0, 100)}${extension}`;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(cellText).join(OPTION_SEPARATOR);
  if (isJsonObject(value)) return String(value.name ?? value.id ?? JSON.stringify(value));
  return String(value);
}

interface FieldFile {
  module: string;
  recordId: string;
  field: string;
  id: string;
  name: string;
  size: number;
}

export interface BackupSource {
  ctx: OrgContext;
  /** Reads every record and field: the backup belongs to the administrators. */
  records: RecordService & RecordViewReader;
  blobs: BlobStore;
  exportContext: ExportContext;
}

const isRowsField = (field: FieldDefinition) => field.dataType === "subform" || !!field.subform;

/**
 * Writes the archives of one organization into `directory`. Only fields of the module metadata
 * reach a record CSV. The settings entry contains the API notice configuration, and PathFinder
 * definitions are included as drafts.
 * Accounts, password hashes, sessions and keys are kept out of the archive.
 * Modules are read one after the other; each is consistent in itself.
 */
export async function writeBackup(
  source: BackupSource,
  directory: string,
  options: {
    at: Date;
    signal?: AbortSignal | undefined;
    /** Called between entries; throws when the run is not wanted any more. */
    checkpoint?: () => Promise<void>;
    partBytes?: number;
  },
): Promise<BackupResult> {
  const { ctx, records, blobs, exportContext } = source;
  const partBytes = options.partBytes ?? PART_BYTES;
  const series = (kind: BackupPart["kind"]) =>
    new PartSeries(directory, kind, partBytes, options.at, options.signal);
  const data = series("data");
  const files = series("files");
  const checkpoint = async () => {
    options.signal?.throwIfAborted();
    await options.checkpoint?.();
  };
  const result = { recordCount: 0, fileCount: 0, missingFiles: 0 };
  const fieldFiles: FieldFile[] = [];

  /** Rows inside records, one CSV for each field: `Quotes_Quoted_Items.csv`. */
  const addRows = async (module: string, fields: readonly FieldDefinition[]) => {
    const rowFields = fields.filter(isRowsField);
    const uploads = fields.filter(isFileField);
    if (!rowFields.length && !uploads.length) return;
    const found = await records.openView(module, { viewId: null });
    const rowsOf = (field: FieldDefinition, value: Parameters<typeof shownRows>[1]) =>
      field.subform ? shownRows(field, value) : subformRows(value);
    // Which columns there are, and which of them point at a record.
    const columns = new Map(rowFields.map((field) => [field.apiName, new Map<string, boolean>()]));
    for await (const record of found) {
      const collect = (field: string, value: unknown) => {
        for (const file of recordFiles(value))
          if (file.id.startsWith("file-"))
            fieldFiles.push({
              module,
              recordId: record.id,
              field,
              id: file.id,
              name: String(file.name),
              size: Number(file.size) || 0,
            });
      };
      for (const field of uploads) collect(field.apiName, record.fields[field.apiName]);
      for (const field of rowFields)
        for (const row of rowsOf(field, record.fields[field.apiName]))
          for (const [name, value] of Object.entries(row)) {
            const known = columns.get(field.apiName);
            const points = isJsonObject(value) && "id" in value;
            if (name !== "id") known?.set(name, known.get(name) || points);
            collect(`${field.apiName}.${name}`, value);
          }
    }
    for (const field of rowFields) {
      const names = [...(columns.get(field.apiName) ?? [])];
      if (!names.length) continue;
      await addCsv(data, `${module}_${field.apiName}`, async (write) => {
        await write(
          serializeRow([
            `${module} Id`,
            "Row",
            ...names.flatMap(([name, points]) => (points ? [name, `${name} Id`] : [name])),
          ]),
        );
        for await (const record of found) {
          let number = 0;
          for (const row of rowsOf(field, record.fields[field.apiName])) {
            number++;
            const wait = write(
              serializeRow([
                record.id,
                String(number),
                ...names.flatMap(([name, points]) => {
                  const value = row[name];
                  const id = isJsonObject(value) ? String(value.id ?? "") : "";
                  return points ? [cellText(value), id] : [cellText(value)];
                }),
              ]),
            );
            if (wait) await wait;
          }
        }
      });
    }
  };

  const addFile = async (name: string, size: number, open: () => Promise<ReadableStream>) => {
    await checkpoint();
    let content: ReadableStream;
    try {
      content = await open();
    } catch (error) {
      if (!(error instanceof BlobNotFoundError || error instanceof NotFoundError)) throw error;
      result.missingFiles++;
      return false;
    }
    await files.add(name, content as unknown as AsyncIterable<Uint8Array>, size);
    result.fileCount++;
    return true;
  };

  try {
    const [apiNotices, pathFinders, canvas] = await Promise.all([
      apiUsageNoticesForBackup(ctx),
      exportPathFinders(ctx),
      canvasForBackup(ctx),
    ]);
    if (apiNotices) {
      await checkpoint();
      const content = Buffer.from(JSON.stringify(apiNotices));
      await data.add(
        "Settings/ApiUsageNotifications.json",
        Readable.from([content]),
        content.length,
      );
    }
    await checkpoint();
    if (pathFinders.length) {
      await data.add(
        "Configuration/PathFinder.json",
        (async function* () {
          yield Buffer.from(
            JSON.stringify(pathFinders.map((finder) => ({ ...finder, status: "draft" }))),
          );
        })(),
      );
    }

    if (canvas.length) {
      await checkpoint();
      await data.add(
        "Configuration/Canvas.json",
        (async function* () {
          yield Buffer.from('{"version":1,"designs":[');
          for (const [index, row] of canvas.entries()) {
            if (index) yield Buffer.from(",");
            yield Buffer.from(JSON.stringify(row));
          }
          yield Buffer.from("]}");
        })(),
      );
    }

    for (const module of await storedModuleNames(ctx)) {
      await checkpoint();
      const { fields } = await records.getModule(module);
      await addCsv(data, module, async (write) => {
        const { rowCount } = await writeRecordsCsv(
          records,
          { module: module as TransferModule, fields: "all" },
          exportableFields(fields),
          NO_LIMITS,
          exportContext,
          write,
          true,
        );
        result.recordCount += rowCount;
      });
      await addRows(module, fields);
    }
    const links = await storedLinkRows(ctx);
    if (links.length)
      await addCsv(data, "Linked_Records", async (write) => {
        for (const row of [["Module", "Record Id", "Linked Module", "Linked Record Id"], ...links])
          await write(serializeRow(row));
      });

    // The table says where each file is, also when its bytes were gone.
    const index: string[][] = [];
    for (const file of await storedAttachmentFiles(ctx)) {
      const name = `Attachments/${archiveFileName(file.id, file.name)}`;
      const added = await addFile(name, file.size, () =>
        blobs.read({ orgId: ctx.orgId, attachmentId: file.storageKey }),
      );
      index.push(["Attachments", file.id, "", file.name, String(file.size), added ? name : ""]);
    }
    const written = new Map<string, string>();
    for (const file of fieldFiles) {
      let name = written.get(file.id);
      if (name === undefined) {
        const wanted = `Record_Files/${archiveFileName(file.id, file.name)}`;
        name = (await addFile(wanted, file.size, () => openRecordFile(ctx, blobs, file.id)))
          ? wanted
          : "";
        written.set(file.id, name);
      }
      index.push([file.module, file.recordId, file.field, file.name, String(file.size), name]);
    }
    if (index.length)
      await addCsv(data, "Files", async (write) => {
        const header = ["Module", "Record Id", "Field", "File Name", "Bytes", "Path"];
        for (const row of [header, ...index]) await write(serializeRow(row));
      });
    await checkpoint();
    await data.close();
    await files.close();
    return { ...result, parts: [...data.parts, ...files.parts] };
  } catch (error) {
    await data.abort();
    await files.abort();
    throw error;
  }
}
