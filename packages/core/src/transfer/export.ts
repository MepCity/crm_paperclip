import { AppError, isAppError, ValidationError } from "../errors";
import {
  type FormatOptions,
  formatNumberInput,
  wallClockAsUtc,
  zoneOffsetMinutes,
} from "../format";
import { isAllDayValue } from "../records/activities";
import { commentsText, isCommentList } from "../records/comments";
import type {
  FieldDefinition,
  FieldValue,
  ModuleMetadata,
  RecordData,
  RecordService,
  RecordViewReader,
} from "../records/contract";
import { fileNames, isFileField } from "../records/files";
import { isMultiLookup, linkedRefs } from "../records/multi-lookup";
import { historyDurationDigits } from "../records/picklist-history";
import { serializeCsv, serializeRow } from "./csv";
import { type ExportFile, type ExportFileWriter, exportFileWriter } from "./export-file";
import { allView, nameFieldOf } from "./import";
import { exportableFields, isReferenceType, OPTION_SEPARATOR } from "./mapping";
import {
  type Actor,
  type ExportRequest,
  type ExportScope,
  englishLocale,
  type TransferLimits,
  type TransferLocale,
} from "./types";

export function exportFields(
  fields: readonly FieldDefinition[],
  request: ExportRequest,
): FieldDefinition[] {
  // The identifier is always emitted once as the first column. Subforms (e.g. line items) are not part of CSV.
  const allowed = exportableFields(fields);
  const selected =
    request.fields === "all"
      ? []
      : "include" in request.fields
        ? request.fields.include
        : request.fields.exclude;
  if (selected.some((name) => name !== "id" && !allowed.some((field) => field.apiName === name)))
    throw new AppError("field_not_allowed", "Choose visible fields.");
  return allowed.filter(
    (field) =>
      request.fields === "all" ||
      ("include" in request.fields
        ? request.fields.include.includes(field.apiName)
        : !request.fields.exclude.includes(field.apiName)),
  );
}
/** What the request covers, as a kind and its data: the history shows it in the reader's words. */
export async function exportScope(
  records: RecordService & RecordViewReader,
  request: Omit<ExportRequest, "fields">,
  metadata: Pick<ModuleMetadata, "pluralLabel">,
): Promise<ExportScope> {
  if (request.ids) return { kind: "selected", count: new Set(request.ids).size };
  const view = request.viewId
    ? await records.getView(request.module, request.viewId)
    : await allView(records, request.module);
  return {
    kind: "view",
    id: view.id,
    name: view.name,
    systemDefined: view.systemDefined,
    plural: metadata.pluralLabel,
  };
}
/** `2026-06-02T00:30:00+03:00`: the reader's clock, and still an exact instant when read back. */
function zonedIso(value: string, timeZone: string): string {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return value;
  const minutes = zoneOffsetMinutes(at, timeZone);
  const pad = (part: number) => String(part).padStart(2, "0");
  const size = Math.abs(minutes);
  const wall = new Date(wallClockAsUtc(at, timeZone)).toISOString().slice(0, 19);
  return `${wall}${minutes < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}
function text(value: FieldValue | undefined): string {
  if (value == null) return "";
  if (typeof value === "object") return "id" in value ? String(value.id) : JSON.stringify(value);
  return String(value);
}
const tooManyRows = () => new AppError("export_too_large", "Export exceeds the row budget.");

export interface ExportContext {
  locale?: TransferLocale;
  /** Members of the organization; owner ids are written as names. */
  actors?: readonly Actor[];
  /** Zone in which date-times are written; omitted keeps the stored UTC text. */
  timeZone?: string;
  /** Notation of numbers; omitted means a decimal point. */
  numberFormat?: FormatOptions;
}
/** Where the text of a CSV goes; a promise asks the export to wait before it goes on. */
export type CsvOutput = (text: string) => Promise<void> | undefined;

/** Writes the header line and one line for each record. */
export async function writeRecordsCsv(
  records: RecordService & RecordViewReader,
  request: ExportRequest,
  fields: readonly FieldDefinition[],
  limits: Pick<TransferLimits, "exportRows" | "selectedIds">,
  context: ExportContext,
  write: CsvOutput,
  /** Without a view or a selection: every record instead of the view of all of them. */
  everything = false,
): Promise<{ rowCount: number }> {
  const locale = context.locale ?? englishLocale;
  const actorNames = new Map((context.actors ?? []).map((actor) => [actor.id, actor.name]));
  const modules = new Map<string, ModuleMetadata>();
  const names = new Map<string, string>();
  const displayName = async (module: string, id: string): Promise<string> => {
    const key = `${module}:${id}`;
    const known = names.get(key);
    if (known !== undefined) return known;
    let name = "";
    try {
      let metadata = modules.get(module);
      if (!metadata) {
        metadata = await records.getModule(module);
        modules.set(module, metadata);
      }
      const nameField = nameFieldOf(metadata);
      const value = nameField ? (await records.get(module, id)).fields[nameField.apiName] : null;
      name = typeof value === "string" ? value : "";
    } catch (error) {
      if (!isAppError(error)) throw error;
    }
    names.set(key, name);
    return name;
  };
  /**
   * Name column first; reference fields also get an id column beside it. Only a name that has to
   * be looked up is a promise: a large export has millions of cells.
   */
  const cells = (
    field: FieldDefinition,
    value: FieldValue | undefined,
    record: RecordData,
  ): string[] | Promise<string[]> => {
    if (field.picklist && typeof value === "string") {
      // Stage keys preserve the source stage even when its UI label is expanded.
      if (request.module === "Deals" && field.apiName === "Stage") return [value];
      // Picklists are written with the option's display label; import accepts either form.
      const option = field.picklist.find((item) => item.storedValue === value);
      return [option?.displayValue ?? value];
    }
    if (field.dataType === "multiselectpicklist" && Array.isArray(value))
      return [
        value
          .map(
            (item) =>
              field.picklist?.find((option) => option.storedValue === item)?.displayValue ??
              String(item),
          )
          .join(OPTION_SEPARATOR),
      ];
    if (isFileField(field)) return [fileNames(value)];
    if (isCommentList(field)) return [commentsText(value) ?? ""];
    if (typeof value === "number") {
      const durationDigits = historyDurationDigits(field);
      if (context.numberFormat || durationDigits !== undefined)
        return [
          formatNumberInput(value, context.numberFormat ?? { locale: "en-US" }, durationDigits),
        ];
    }
    // An all-day event has a day and no clock, so its stored day is written as it is.
    if (
      field.dataType === "datetime" &&
      typeof value === "string" &&
      context.timeZone &&
      !isAllDayValue(record, field.apiName)
    )
      return [zonedIso(value, context.timeZone)];
    if (!isReferenceType(field.dataType)) return [text(value)];
    if (value == null || value === "") return ["", ""];
    if (isMultiLookup(field)) {
      const refs = linkedRefs(value);
      const all = (texts: readonly string[]) => texts.join(`${OPTION_SEPARATOR} `);
      return [all(refs.map((ref) => ref.name || ref.id)), all(refs.map((ref) => ref.id))];
    }
    if (field.dataType === "ownerlookup" && Array.isArray(value)) {
      const ids = value.map(String);
      return [
        ids.map((id) => actorNames.get(id) ?? id).join(OPTION_SEPARATOR),
        ids.join(OPTION_SEPARATOR),
      ];
    }
    if (typeof value === "string")
      return [field.dataType === "ownerlookup" ? (actorNames.get(value) ?? value) : value, value];
    if (typeof value === "object" && "id" in value) {
      const id = String(value.id);
      const own = "name" in value && typeof value.name === "string" ? value.name : "";
      const module = "module" in value ? String(value.module) : (field.lookup?.module ?? "");
      return own || !module
        ? [own || id, id]
        : displayName(module, id).then((name) => [name || id, id]);
    }
    return [text(value), ""];
  };
  if (request.ids && request.viewId)
    throw new ValidationError({ scope: ["Choose a view or selected records."] });
  if (request.ids && request.ids.length > limits.selectedIds)
    throw new AppError("export_too_large", "Too many selected records.");
  const view =
    request.ids || everything
      ? undefined
      : request.viewId
        ? await records.getView(request.module, request.viewId)
        : await allView(records, request.module);
  const headers = [
    locale.recordIdLabel,
    ...fields.flatMap((field) => {
      const label = locale.fieldLabel(request.module, field);
      return isReferenceType(field.dataType) ? [label, locale.idColumnLabel(label)] : [label];
    }),
  ];
  const rows =
    view || everything
      ? await records.openView(request.module, { viewId: view?.id ?? null })
      : undefined;
  if (rows && rows.total > limits.exportRows) throw tooManyRows();
  let rowCount = 0;
  const append = async (record: RecordData) => {
    rowCount++;
    if (rowCount > limits.exportRows) throw tooManyRows();
    const values = fields.map((field) => cells(field, record.fields[field.apiName], record));
    const ready = values.every((value) => Array.isArray(value))
      ? values
      : await Promise.all(values);
    const wait = write(serializeRow([record.id, ...ready.flat()]));
    if (wait) await wait;
  };
  await write(serializeCsv(headers, []));
  if (rows) for await (const record of rows) await append(record);
  else for (const id of new Set(request.ids)) await append(await records.get(request.module, id));
  return { rowCount };
}

export async function exportRecords(
  records: RecordService & RecordViewReader,
  request: ExportRequest,
  fields: FieldDefinition[],
  limits: TransferLimits,
  context: ExportContext = {},
  file: ExportFileWriter = exportFileWriter(),
): Promise<{ file: ExportFile; rowCount: number }> {
  try {
    const written = await writeRecordsCsv(records, request, fields, limits, context, (text) => {
      const wait = file.write(text);
      if (file.bytes > limits.exportBytes)
        throw new AppError("export_too_large", "Export exceeds the byte budget.");
      return wait;
    });
    return { file: await file.finish(), ...written };
  } catch (error) {
    await file.abort();
    throw error;
  }
}
