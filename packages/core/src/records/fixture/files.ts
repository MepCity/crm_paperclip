import { errorText, ValidationError } from "../../errors";
import type { FieldDefinition, FieldValue, RecordData, RecordInput } from "../contract";
import {
  IMAGE_TYPES,
  isFileField,
  isImageField,
  isRecordFileId,
  type RecordFile,
  recordFiles,
} from "../files";
import { type SubformRow, subformColumns, subformRows } from "../subform";
import { checkRows } from "./subforms";

type Fields = Readonly<Record<string, FieldValue>>;

const columnsWithFiles = (field: FieldDefinition) => subformColumns(field).filter(isFileField);
const holdsFiles = (field: FieldDefinition) => isFileField(field) || isImageField(field);

/** Every file the fields of a record hold, the rows of its subforms included. */
export const filesOf = (fields: readonly FieldDefinition[], values: Fields): RecordFile[] =>
  fields.flatMap((field) => {
    if (holdsFiles(field)) return [...recordFiles(values[field.apiName])];
    const columns = columnsWithFiles(field);
    return columns.length
      ? subformRows(values[field.apiName]).flatMap((row) =>
          columns.flatMap(({ apiName }) => recordFiles(row[apiName])),
        )
      : [];
  });

/**
 * The files of a write as they are stored. A caller only names them: a file has to be known
 * already, because the record holds it or the caller has just uploaded it, and what is stored
 * about it comes from there.
 */
export function settledFiles(
  fields: readonly FieldDefinition[],
  input: RecordInput,
  known: ReadonlyMap<string, RecordFile>,
  stored: Fields = {},
): RecordInput {
  const settle = (field: FieldDefinition, value: FieldValue, before: unknown): FieldValue => {
    const refuse = (...text: Parameters<typeof errorText>) => {
      throw new ValidationError({ [field.apiName]: [errorText(...text)] });
    };
    // What is no list of files is refused with the other values that do not fit.
    if (!Array.isArray(value) || recordFiles(value).length !== value.length) return value;
    const ids = [...new Set(recordFiles(value).map((file) => file.id))];
    const max = field.upload?.maxFiles ?? 1;
    const held = new Set(recordFiles(before).map((file) => file.id));
    // When the limit was lowered later, what the record holds may stay, but nothing new joins it.
    if (ids.length > max && ids.some((id) => !held.has(id)))
      refuse("fileLimit", `At most ${max} files are possible.`, { max: String(max) });
    const files = ids.map((id) => {
      const file = known.get(id);
      if (!file) return refuse("fileGone", "This file no longer exists. Upload it again.");
      if (isImageField(field) && !IMAGE_TYPES.includes(file.type))
        refuse("imageOnly", "Choose a JPG, PNG or GIF image.");
      return { id: file.id, name: file.name, size: file.size, type: file.type };
    });
    return files.length ? (files as FieldValue) : null;
  };
  const next: Record<string, FieldValue> = {};
  const errors = {};
  for (const field of fields) {
    const value = input[field.apiName];
    if (value == null) continue;
    if (holdsFiles(field)) {
      try {
        next[field.apiName] = settle(field, value, stored[field.apiName]);
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        Object.assign(errors, { [field.apiName]: error.fieldErrorTexts?.[field.apiName] });
      }
    } else if (columnsWithFiles(field).length) {
      const before = new Map(subformRows(stored[field.apiName]).map((row) => [row.id, row]));
      const cells = new Map<SubformRow, Fields>();
      Object.assign(
        errors,
        checkRows(field, value, (_cells, columns, row) => {
          cells.set(
            row,
            Object.fromEntries(
              columns
                .filter((column) => isFileField(column) && row[column.apiName] != null)
                .map((column) => [
                  column.apiName,
                  settle(
                    column,
                    row[column.apiName] as FieldValue,
                    before.get(row.id)?.[column.apiName],
                  ),
                ]),
            ),
          );
        }),
      );
      next[field.apiName] = subformRows(value).map((row) => ({
        ...row,
        ...cells.get(row),
      })) as FieldValue;
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return Object.keys(next).length ? { ...input, ...next } : input;
}

/** Includes file references in removed fields and in subform rows. */
export function recordFileIds({ fields }: RecordData): string[] {
  const ids: string[] = [];
  for (const match of JSON.stringify(fields).matchAll(/"(file-[^"\\]{36})"/g)) {
    const id = match[1];
    if (id && isRecordFileId(id)) ids.push(id);
  }
  return ids;
}
