import { ConflictError, errorText, isAppError, ValidationError } from "@crm/core/errors";
import { isClosed } from "@crm/core/masking/model";
import type { FieldValue, ModuleMetadata, RecordViewReader } from "@crm/core/records";
import { typedNameField } from "@/server/record-name";
import { invalid } from "./codec";
import { type ErrorLocalizer, encodeError } from "./errors";
import { MAX_RECORDS_PER_REQUEST } from "./limits";
import type { OperationResult } from "./operations";
import type { WireWriteResult } from "./types";

/** The records of a request that writes each of them with values of its own. */
export function rowsOf(data: unknown): readonly unknown[] {
  if (!Array.isArray(data) || !data.length)
    invalid("data", errorText("sendAtLeastOneRecord", "Send at least one record."));
  if (data.length > MAX_RECORDS_PER_REQUEST) {
    const text = errorText(
      "apiRecordLimit",
      `A request can hold at most ${MAX_RECORDS_PER_REQUEST} records.`,
      { max: MAX_RECORDS_PER_REQUEST },
    );
    throw new ValidationError({ data: [text] }, text, "limit");
  }
  return data;
}

/**
 * Writes one record after the other, each like a request of its own, and answers with one result
 * per record in their order. 200: all were written; 207: some were. When none was, the status is
 * the one their errors share, or 400.
 */
export async function each(
  rows: readonly unknown[],
  write: (row: unknown) => Promise<WireWriteResult>,
  localizer?: () => Promise<ErrorLocalizer>,
): Promise<OperationResult> {
  const data: unknown[] = [];
  const refused: number[] = [];
  const localize = await localizer?.();
  for (const row of rows) {
    try {
      data.push(...(await write(row)).data);
    } catch (error) {
      if (!isAppError(error)) console.error("Unexpected API error", error);
      const { status, body } = encodeError(error, localize);
      data.push(body);
      refused.push(status);
    }
  }
  const [first = 200] = refused;
  if (!refused.length) return { status: 200, body: { data } };
  if (refused.length < rows.length) return { status: 207, body: { data } };
  return { status: refused.every((status) => status === first) ? first : 400, body: { data } };
}

/** The field of a module that recognizes its records although several may share a value. */
const RECOGNIZED_BY: Readonly<Record<string, string | null>> = {
  Leads: "Email",
  Contacts: "Email",
  Partner_Contacts: "Email",
  // Their subjects repeat by nature.
  ...{ Tasks: null, Events: null, Calls: null, Notes: null },
  ...{ Appointments__s: null, Deal_Registrations: null },
};

/**
 * The fields an upsert looks for an existing record by, in their order. Unique fields are always
 * among them. A field the person sees only a mask of is not: a match would tell the value.
 */
export function checkedFields(metadata: ModuleMetadata, wanted: unknown): readonly string[] {
  const own = RECOGNIZED_BY[metadata.apiName];
  const system = own === undefined ? typedNameField(metadata.apiName) : own;
  const open = metadata.fields.filter((field) => !isClosed(field));
  const possible = open
    .filter((field) => field.unique || field.apiName === system)
    .sort((a, b) => Number(b.apiName === system) - Number(a.apiName === system))
    .map((field) => field.apiName);
  if (wanted === undefined) return possible;
  if (!Array.isArray(wanted) || wanted.some((name) => !possible.includes(name)))
    invalid(
      "duplicate_check_fields",
      errorText("chooseDuplicateFields", `Choose from: ${possible.join(", ") || "-"}.`, {
        fields: possible.join(", ") || "-",
      }),
    );
  const unique = open.filter((field) => field.unique).map((field) => field.apiName);
  return [...new Set([...(wanted as string[]), ...unique])];
}

/** The record an upsert changes: the one that the first field with a match finds. */
export async function existing(
  records: RecordViewReader,
  metadata: ModuleMetadata,
  fields: readonly string[],
  input: Readonly<Record<string, FieldValue>>,
): Promise<{ id: string; field: string } | null> {
  const module = metadata.apiName;
  for (const field of fields) {
    const value = input[field];
    if ((typeof value !== "string" || !value.trim()) && typeof value !== "number") continue;
    const found: string[] = [];
    const filters = { field, comparator: "equal" as const, value };
    // A converted lead is no lead any more; nothing changes it.
    for await (const record of await records.openView(module, { viewId: null, filters }))
      if (record.fields.Converted__s !== true && found.push(record.id) > 1) break;
    if (found.length > 1)
      throw new ConflictError(
        errorText(
          "upsertSeveral",
          `Several records have this value in the field ${field}; update one of them by its id.`,
          { field },
        ),
      );
    if (found[0]) return { id: found[0], field };
  }
  return null;
}
