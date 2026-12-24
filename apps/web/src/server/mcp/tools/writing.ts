import { getAccessSnapshot } from "@crm/core/access";
import {
  ConflictError,
  type FieldErrors,
  ForbiddenError,
  isAppError,
  ValidationError,
} from "@crm/core/errors";
import { RequestKeyTaken, requestKeys } from "@crm/core/mcp";
import type { ModuleMetadata, RecordInput } from "@crm/core/records";
import { readFixtureModuleProjection } from "@crm/core/records/fixture/metadata-projection";
import type { OrgTransaction } from "@crm/db/tenancy";
import { z } from "zod";
import { type PermissionSpec, permissionAllows, resolveSpec } from "@/lib/access/route-permission";
import { operationDeps } from "@/lib/api/operation-route";
import { operationPermission } from "@/lib/api/route-permissions";
import { encodeError, type WireErrorBody } from "@/lib/api/wire/errors";
import { MAX_RECORDS_PER_REQUEST } from "@/lib/api/wire/limits";
import type { Operation, OperationDeps } from "@/lib/api/wire/operations";
import type { WireWriteResult } from "@/lib/api/wire/types";
import { ANSWER_LIMIT, type ToolContext } from "../tool";
import { formatOf, valuesInput, wireRecord } from "./value-formats";

export const MAX_ROWS = MAX_RECORDS_PER_REQUEST;

export const rowsInput = z.array(valuesInput).min(1).max(MAX_ROWS);
const ID_LENGTH = 60;
export const idInput = z.string().min(1).max(ID_LENGTH);
export const idsInput = z.array(idInput).min(1).max(MAX_ROWS);
export const requestKeyInput = z
  .string()
  .min(8)
  .max(100)
  .describe(
    "A new random text for this call, such as a UUID. If no answer reaches you, repeat the call with the same key: nothing is stored twice.",
  );
/** What the descriptions of the tools with rows say about their answer. */
export const ROWS_ANSWER =
  "Each record is written on its own: a refused one does not stop the others. The answer has one result per record in your order, with its id or what to correct; send only the refused ones again.";

/** Refuses what the profile of the person does not allow, before anything runs. */
export async function assertAllowed(
  { ctx }: ToolContext,
  spec: PermissionSpec,
  module: string,
): Promise<void> {
  const request = { params: { module } };
  if (permissionAllows(await getAccessSnapshot(ctx), resolveSpec(spec, request), request)) return;
  throw new ForbiddenError(
    `The profile of the person does not allow this in ${module}. Tell them; do not look for another way.`,
    "permission_denied",
  );
}

/**
 * Runs an operation of the REST API with the right it declares there: the same checks, services and
 * side effects as a request of a program. Its errors stay in English, for the model.
 */
export async function runOperation(
  tools: ToolContext,
  operation: Operation,
  {
    params,
    body,
    query = {},
  }: {
    params: { module: string; recordId?: string };
    body?: unknown;
    query?: Record<string, string>;
  },
  change?: (records: OperationDeps["records"]) => OperationDeps["records"],
): Promise<unknown> {
  await assertAllowed(tools, operationPermission(operation.method, operation.path), params.module);
  const { localizer: _, ...deps } = operationDeps(tools.ctx);
  const records = change?.(deps.records) ?? deps.records;
  return (await operation.run({ ...deps, records }, { params, query, body })).body;
}

/** Creations that run in this process, by key and content; a repeated call waits for the first. */
const running = new Map<string, Promise<unknown>>();

/**
 * Lets every record be stored once per request key. Its content belongs to the key, so a key that is
 * used again for something else stores that; equal records of one call are told apart by number.
 */
export function storedOnce({ ctx }: ToolContext, requestKey: string) {
  const seen = new Map<string, number>();
  const repeated = new Set<string>();
  const change = (records: OperationDeps["records"]): OperationDeps["records"] => {
    const create: typeof records.create = async (module, input: RecordInput, options) => {
      const values = JSON.stringify([
        module,
        Object.entries(input).sort(([a], [b]) => (a < b ? -1 : 1)),
      ]);
      const number = (seen.get(values) ?? 0) + 1;
      seen.set(values, number);
      const content = JSON.stringify([values, number]);
      const known = async () => {
        const id = await keys.find(content);
        if (id === undefined) return undefined;
        repeated.add(id);
        return records.get(module, id).catch((error: unknown) => {
          throw isAppError(error) && error.code === "not_found" ? madeAndGone(id) : error;
        });
      };
      const make = async () => {
        let noted: string | undefined;
        const note = async (id: string, tx?: OrgTransaction) => {
          await keys.note(content, id, tx);
          noted = id;
        };
        try {
          const record = await records.create(module, input, {
            ...options,
            alongside: (tx, id) => note(id, tx),
          });
          if (noted === undefined) await note(record.id);
          return record;
        } catch (error) {
          if (error instanceof RequestKeyTaken) {
            const first = await known();
            if (first) return first;
          }
          // An approval that could not be asked for takes the record back after it was stored.
          const id = noted;
          if (id !== undefined && !(await records.get(module, id).catch(() => null)))
            await keys.forget(content);
          throw error;
        }
      };
      const turn = JSON.stringify([ctx.orgId, ctx.userId, requestKey, content]);
      const before = running.get(turn);
      if (before) {
        beside = true;
        await before.catch(() => undefined);
      }
      if (beside) keys = requestKeys(ctx, requestKey);
      const work = known().then((record) => record ?? make());
      running.set(turn, work);
      try {
        return await work;
      } finally {
        if (running.get(turn) === work) running.delete(turn);
      }
    };
    return new Proxy(records, {
      get: (target, name) => (name === "create" ? create : Reflect.get(target, name, target)),
    });
  };
  let keys = requestKeys(ctx, requestKey);
  /** The same call runs at the same time, so what was read before says nothing about later rows. */
  let beside = false;
  return { change, repeated };
}

const madeAndGone = (id: string) =>
  new ConflictError(
    `An earlier call with this request_key made this as ${id}, and it has been deleted since, or the person no longer sees it. It was not made again. restoreRecycleBinRecords brings it back; a new request_key makes a new one.`,
  );

export interface RowResult {
  /** Its place in the input, from 1. */
  row: number;
  id?: string;
  status: string;
  [more: string]: unknown;
}

type Refusal = Pick<WireErrorBody, "code" | "message"> & {
  fields?: Record<string, readonly string[]>;
};

export const HIDDEN_FIELD =
  "A field that the person may not see stands in the way. Tell them that somebody who manages the CRM has to help.";

/** The fields a module has and this person does not see. */
export async function hiddenFields(
  { ctx }: ToolContext,
  { apiName, fields }: Pick<ModuleMetadata, "apiName" | "fields">,
): Promise<ReadonlySet<string>> {
  const all = await readFixtureModuleProjection(ctx.orgId, apiName);
  const seen = new Set(fields.map((field) => field.apiName));
  return new Set(all.fields.flatMap((field) => (seen.has(field.apiName) ? [] : [field.apiName])));
}

/**
 * Errors by field without the names of hidden fields. The rules of an organization can ask for such
 * a field, and its name alone tells that it is there. A name the caller sent tells nothing new.
 */
export function seenErrors(
  errors: FieldErrors,
  hidden: ReadonlySet<string>,
  sent: Readonly<Record<string, unknown>> = {},
): { fields: FieldErrors; concealed: boolean } {
  const all = Object.entries(errors);
  const seen = all.filter(
    ([name]) => Object.hasOwn(sent, name) || !hidden.has(name.split("[")[0] ?? name),
  );
  return { fields: Object.fromEntries(seen), concealed: seen.length < all.length };
}

/** What was wrong with one record, by the names the model used. */
export function refusalOf(
  { apiName, fields: known }: Pick<ModuleMetadata, "apiName" | "fields">,
  sent: Readonly<Record<string, unknown>>,
  { code, message, details }: WireErrorBody,
  hidden: ReadonlySet<string> = new Set(),
): Refusal {
  if (code === "INTERNAL_ERROR")
    return { code, message: "Something went wrong. Read the record before you send it again." };
  if (code === "field_forbidden") {
    const closed = known.filter(
      ({ apiName, readOnly }) => readOnly && Object.hasOwn(sent, apiName),
    );
    const text = ["The person may read this field but not change it."];
    return {
      ...{ code, message },
      ...(closed.length
        ? { fields: Object.fromEntries(closed.map(({ apiName }) => [apiName, text])) }
        : {}),
    };
  }
  const { fields, concealed } = seenErrors(details.fields ?? {}, hidden, sent);
  const entries = Object.entries(fields).map(([name, texts]) => [
    name,
    texts.map((text) =>
      text === "Unknown field."
        ? `${apiName} has no such field that the person may see. getFields gives the API names.`
        : text,
    ),
  ]);
  return {
    ...{ code, message: concealed ? HIDDEN_FIELD : message },
    ...(entries.length ? { fields: Object.fromEntries(entries) } : {}),
  };
}

/** The record service says this of a field that no value would be right for. */
const SYSTEM_MANAGED = "This field is system managed.";

/** How the refused values should look, once per field however many records had it wrong. */
function formatsOf({ fields }: Pick<ModuleMetadata, "fields">, results: readonly RowResult[]) {
  const names = new Set(
    results.flatMap(({ code, fields: wrong }) =>
      code === "field_forbidden"
        ? []
        : Object.entries((wrong ?? {}) as Record<string, readonly string[]>)
            .filter(([, texts]) => !texts.includes(SYSTEM_MANAGED))
            .map(([name]) => name.split("[")[0]),
    ),
  );
  return Object.fromEntries(
    fields
      .filter(({ apiName, readOnly }) => names.has(apiName) && !readOnly)
      .map((field) => [field.apiName, formatOf(field)]),
  );
}

/** Errors a model still gets when there are too many to tell all of them. */
const shortened = ({ fields, message, ...result }: RowResult): RowResult => ({
  ...result,
  ...(message === undefined ? {} : { message: String(message).slice(0, 120) }),
  ...(fields
    ? {
        fields: Object.fromEntries(
          Object.entries(fields as Record<string, readonly string[]>)
            .slice(0, 2)
            .map(([name, texts]) => [name, [String(texts[0]).slice(0, 100)]]),
        ),
      }
    : {}),
});

/** What is left when even the shortened errors are too long: which records were refused. */
const bare = ({ row, id, status, code }: RowResult): RowResult => ({
  ...{ row, status },
  ...(id === undefined ? {} : { id }),
  ...(code === undefined ? {} : { code }),
});

const fits = (answer: unknown) => JSON.stringify(answer).length <= ANSWER_LIMIT - 2_000;

/**
 * The answer to a call with rows. It never gets too long to be sent, as the records are written by
 * then. When every row was refused the call is an error, as it is in the API.
 */
export function rowsAnswer(
  module: Pick<ModuleMetadata, "fields">,
  results: readonly RowResult[],
  more: Record<string, unknown> = {},
): unknown {
  const refused = results.filter(({ status }) => status === "refused").length;
  const formats = formatsOf(module, results);
  const answer = { done: results.length - refused, refused, results, ...more };
  const whole = Object.keys(formats).length ? { ...answer, expected_values: formats } : answer;
  const short = results.map(shortened);
  const shown = [whole, { ...whole, results: short }, { ...answer, results: short }].find(fits) ?? {
    ...answer,
    results: results.map(bare),
  };
  if (refused < results.length) return shown;
  throw new ValidationError({}, `Nothing was changed. ${JSON.stringify(shown)}`);
}

/** Writes rows through an operation of the API that takes a list and answers row by row. */
export async function writeRows(
  tools: ToolContext,
  operation: Operation,
  module: ModuleMetadata,
  rows: readonly Readonly<Record<string, unknown>>[],
  {
    body = {},
    change,
    done,
  }: {
    body?: Record<string, unknown>;
    change?: (records: OperationDeps["records"]) => OperationDeps["records"];
    done: (result: WireWriteResult["data"][number]) => Omit<RowResult, "row" | "id">;
  },
): Promise<RowResult[]> {
  const hidden = await hiddenFields(tools, module);
  const refuse = (index: number, error: WireErrorBody): RowResult => ({
    row: index + 1,
    // What was sent as an id can be any text; more than an id has is not worth repeating.
    ...(typeof rows[index]?.id === "string" ? { id: rows[index].id.slice(0, ID_LENGTH) } : {}),
    status: "refused",
    ...refusalOf(module, rows[index] ?? {}, error, hidden),
  });
  const results = new Map<number, RowResult>();
  const sent: { index: number; data: Record<string, unknown> }[] = [];
  for (const [index, row] of rows.entries())
    try {
      sent.push({ index, data: wireRecord(module, row) });
    } catch (error) {
      results.set(index, refuse(index, encodeError(error).body));
    }
  const run = async (): Promise<readonly (WireWriteResult["data"][number] | WireErrorBody)[]> => {
    try {
      const answer = await runOperation(
        tools,
        operation,
        {
          params: { module: module.apiName },
          body: { ...body, data: sent.map(({ data }) => data) },
        },
        change,
      );
      return (answer as WireWriteResult).data;
    } catch (error) {
      // One record alone is answered with its error, unless the person may not write at all.
      if (sent.length > 1 || !isAppError(error) || error.code === "permission_denied") throw error;
      return [encodeError(error).body];
    }
  };
  if (sent.length)
    for (const [at, result] of (await run()).entries()) {
      const index = sent[at]?.index ?? at;
      results.set(
        index,
        result.status === "error"
          ? refuse(index, result)
          : ({ row: index + 1, id: result.details.id, ...done(result) } as RowResult),
      );
    }
  return [...results].sort(([a], [b]) => a - b).map(([, result]) => result);
}
