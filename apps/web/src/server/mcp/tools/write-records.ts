import { isAppError } from "@crm/core/errors";
import { z } from "zod";
import { encodeError } from "@/lib/api/wire/errors";
import { operations } from "@/lib/api/wire/operations";
import { defineTool } from "../tool";
import { moduleInput, readModule } from "./modules";
import { VALUE_FORMATS } from "./value-formats";
import {
  idsInput,
  MAX_ROWS,
  ROWS_ANSWER,
  type RowResult,
  requestKeyInput,
  rowsAnswer,
  rowsInput,
  runOperation,
  storedOnce,
  writeRows,
} from "./writing";

export const createRecords = defineTool({
  name: "createRecords",
  title: "Create records",
  description: `Creates up to ${MAX_ROWS} records of one module, each an object of field API names and values. Required fields, validation, duplicate checks and workflow rules work as on the pages of the CRM. Search first, or take upsertRecords, when a record may be there already. For notes take createNotes.
${ROWS_ANSWER}
${VALUE_FORMATS}`,
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: z.strictObject({
    module: moduleInput,
    records: rowsInput.describe('For example [{"Last_Name": "Yılmaz", "Company": "Örnek A.Ş."}].'),
    request_key: requestKeyInput,
  }),
  module: ({ module }) => module,
  async run(tools, { module: name, records, request_key }) {
    const module = await readModule(tools, name);
    const { change, repeated } = storedOnce(tools, request_key);
    const results = await writeRows(tools, operations.create, module, records, {
      change,
      done: ({ details }) => ({ status: repeated.has(details.id) ? "stored_before" : "created" }),
    });
    return rowsAnswer(module, results);
  },
});

export const updateRecords = defineTool({
  name: "updateRecords",
  title: "Update records",
  description: `Changes up to ${MAX_ROWS} records of one module by their ids. Send only the fields that change; the others stay. A new Owner hands the record over. Values as in createRecords.
${ROWS_ANSWER}`,
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({
    module: moduleInput,
    records: rowsInput.describe('For example [{"id": "…", "Phone": "+90 212 555 01 01"}].'),
  }),
  module: ({ module }) => module,
  async run(tools, { module: name, records }) {
    const module = await readModule(tools, name);
    return rowsAnswer(
      module,
      await writeRows(tools, operations.updateSeveral, module, records, {
        done: () => ({ status: "updated" }),
      }),
    );
  },
});

export const upsertRecords = defineTool({
  name: "upsertRecords",
  title: "Update or create records",
  description: `Changes the record that has the same value in a duplicate-check field, or creates one; up to ${MAX_ROWS} rows. Checked are the e-mail address of leads and contacts, the name in most other modules, and every unique field; activities have none and are always created. A row that fits several records is refused. Values as in createRecords; a new record needs all required fields.
${ROWS_ANSWER}`,
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({
    module: moduleInput,
    records: rowsInput,
    duplicate_check_fields: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(10)
      .optional()
      .describe(
        "API names of the fields to look by, in this order; unique fields are always checked. Without it: all that the module offers.",
      ),
    request_key: requestKeyInput,
  }),
  module: ({ module }) => module,
  async run(tools, { module: name, records, duplicate_check_fields, request_key }) {
    const module = await readModule(tools, name);
    const { change, repeated } = storedOnce(tools, request_key);
    const results = await writeRows(tools, operations.upsert, module, records, {
      body: duplicate_check_fields ? { duplicate_check_fields } : {},
      change,
      done: ({ details, action, duplicate_field }) =>
        action === "update"
          ? { status: "updated", found_by: duplicate_field }
          : { status: repeated.has(details.id) ? "stored_before" : "created" },
    });
    return rowsAnswer(module, results);
  },
});

export const deleteRecords = defineTool({
  name: "deleteRecords",
  title: "Delete records",
  description: `Moves up to ${MAX_ROWS} records of one module to the recycle bin with their notes, tasks and files. Ask the person before you delete anything they did not name. All are deleted or none; the answer says which one was refused. restoreRecycleBinRecords brings them back within 60 days.`,
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({ module: moduleInput, ids: idsInput }),
  module: ({ module }) => module,
  async run(tools, { module: name, ids: given }) {
    const module = await readModule(tools, name);
    const { apiName } = module;
    const ids = [...new Set(given)];
    const [recordId = "", ...others] = ids;
    try {
      const related = (await tools.records.previewDelete?.(apiName, ids))?.related ?? [];
      await (others.length
        ? runOperation(tools, operations.massDelete, { params: { module: apiName }, body: { ids } })
        : runOperation(tools, operations.delete, {
            params: { module: apiName, recordId },
            body: {},
          }));
      return rowsAnswer(
        module,
        given.map((id, index) => ({ row: index + 1, id, status: "deleted" })),
        related.length ? { deleted_with_them: related } : {},
      );
    } catch (error) {
      if (!isAppError(error) || error.code === "permission_denied") throw error;
      const { body } = encodeError(error);
      const results: RowResult[] = [];
      for (const [index, id] of given.entries()) {
        const reason = await refusalOfDelete(tools, apiName, id);
        results.push({
          ...{ row: index + 1, id, status: "refused" },
          message:
            reason ??
            (others.length
              ? "Fine by itself; it stays because another one was refused."
              : body.message),
        });
      }
      return rowsAnswer(module, results, { reason: body.message });
    }
  },
});

/** Why one record of several cannot be deleted; null when it could. */
async function refusalOfDelete(
  { records }: Parameters<typeof readModule>[0],
  module: string,
  id: string,
): Promise<string | null> {
  try {
    return (await records.previewDelete?.(module, [id]))?.refusal?.text ?? null;
  } catch (error) {
    if (!isAppError(error)) throw error;
    if (error.code !== "not_found") return error.message;
    const gone = await records.get(module, id).catch((reason: unknown) => reason);
    return isAppError(gone) && "restorable" in gone
      ? "It is in the recycle bin already."
      : error.message;
  }
}
