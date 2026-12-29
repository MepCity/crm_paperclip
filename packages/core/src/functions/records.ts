import { createHash, randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { CONNECTION_LIMITS } from "../connections/model";
import { isDatabaseFailure } from "../database-failure";
import {
  AppError,
  type ErrorText,
  errorText,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { MAX_FIELD_API_NAME } from "../records/address-fields";
import {
  type Criteria,
  type FieldDefinition,
  type ListTypes,
  lookupTargetModules,
  type RecordData,
  type RecordInput,
  type RecordService,
  type WrittenValues,
} from "../records/contract";
import { isJsonObject } from "../records/json";
import { LastRead, READ_KEY } from "../records/last-read";
import { isMultiLookup, singleLookup } from "../records/multi-lookup";
import { subformColumns, subformRows } from "../records/subform";
import { holdsRows, rowKey } from "../records/write-conflict";
import type { OrgContext } from "../tenancy/types";
import { allView } from "../transfer/import";
import { FUNCTION_LIMITS, type FunctionLimits } from "./limits";
import type { FunctionArgument } from "./model";
import { StopRunError } from "./sandbox";
import { argumentValues, clean, UnusableValueError } from "./values";

/** The part of the ordinary record service a function reaches, bound to one person. */
export type FunctionRecords = Pick<
  RecordService,
  "getModule" | "listViews" | "list" | "get" | "create" | "update"
>;

const name = z.string().min(1).max(MAX_FIELD_API_NAME);
const id = z.string().min(1).max(100);
const fields = z.record(name, z.unknown());
const comparator = z.enum([
  "equal",
  "not_equal",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
  "less_than",
  "less_equal",
  "greater_than",
  "greater_equal",
  "between",
  "not_between",
]);
const condition = z.strictObject({ field: name, comparator, value: z.unknown().default(null) });
const query = z.strictObject({
  /** Conditions that must all hold, or with `match: "any"` one of them. */
  where: z.array(condition).max(25).default([]),
  match: z.enum(["all", "any"]).default("all"),
  fields: z.array(name).max(200).optional(),
  sort: z.strictObject({ field: name, order: z.enum(["asc", "desc"]) }).optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  perPage: z
    .union([10, 20, 30, 40, 50, 100, FUNCTION_LIMITS.maxPerPage].map((size) => z.literal(size)))
    .default(FUNCTION_LIMITS.perPage),
});
/** What a write starts afterwards. An empty list keeps workflow rules from running. */
const writeOptions = z.strictObject({ trigger: z.array(z.literal("workflow")).max(1).optional() });
const updateOptions = writeOptions.extend({
  /** The values the code read of the fields it sends: others' changes are kept. Null writes over. */
  seen: fields.nullish(),
});
const plainValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
type PlainValue = z.infer<typeof plainValue>;
const requestSchema = z.union([
  z.tuple([z.literal("getVariable"), name]),
  z.tuple([z.literal("setVariable"), name, plainValue]),
  z.tuple([z.literal("query"), name, z.record(name, z.union([plainValue, z.array(plainValue)]))]),
  z.tuple([z.literal("invokeUrl"), z.record(z.string(), z.unknown())]),
  z.tuple([z.literal("raiseSignal"), z.record(z.string(), z.unknown())]),
  z.tuple([z.literal("get"), name, id]),
  z.tuple([z.literal("search"), name, query]),
  z.tuple([z.literal("create"), name, fields, writeOptions.optional()]),
  z.tuple([z.literal("update"), name, id, fields, updateOptions.optional()]),
  z.tuple([
    z.literal("related"),
    name,
    id,
    name,
    query.pick({ fields: true, page: true, perPage: true }).extend({ field: name.optional() }),
  ]),
  z.tuple([z.literal("users")]),
  z.tuple([z.literal("call"), z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,49}$/), fields]),
]);
type Request = z.infer<typeof requestSchema>;

/** What code reaches besides records; the application hands it over. */
export interface FunctionTools {
  getVariable: (ctx: OrgContext, name: string) => Promise<unknown>;
  setVariable: (ctx: OrgContext, name: string, value: unknown) => Promise<unknown>;
  /** A stored query, answered with the rights of the person. */
  query: (
    ctx: OrgContext,
    name: string,
    params: Record<string, PlainValue | PlainValue[]>,
  ) => Promise<unknown>;
  /** A request to an outside service through a connection. */
  invokeUrl: (ctx: OrgContext, request: Record<string, unknown>) => Promise<unknown>;
  /** A signal of the administrator's own about a person the run may see (ADR 0039). */
  raiseSignal: (ctx: OrgContext, signal: Record<string, unknown>) => Promise<unknown>;
  users: (
    ctx: OrgContext,
  ) => Promise<readonly { id: string; name: string; email: string; active: boolean }[]>;
}

interface FunctionCalls {
  resolve(
    ctx: OrgContext,
    apiName: string,
  ): Promise<{
    apiName: string;
    code: string;
    arguments: readonly FunctionArgument[];
  } | null>;
  remember(values: Readonly<Record<string, unknown>>): void;
  signal?: AbortSignal;
}

export interface ErrorForCode {
  message: string;
  fields?: Record<string, string[]>;
}
const WRITES = new Set(["create", "update", "setVariable", "raiseSignal"]);
export interface RecordGate {
  call: (request: string, signal?: AbortSignal, depth?: number) => Promise<string>;
  used: { calls: number; writes: number };
  /** Whether it asked for anything that stays: a write or a call to another service. */
  changed: boolean;
  /** The database failure that stopped the run; the code is not told and cannot go on. */
  database?: unknown;
}

/** `$access` says what the person may do, not what the record holds. */
const plain = ({ id: recordId, fields: values }: RecordData) => ({ id: recordId, ...values });

/** What the memory of the code is told beside an answer: how to compare, and what was changed. */
interface Aside {
  types?: ListTypes;
  written?: WrittenValues;
}

/** The records as code gets them; a row says what of it counts when two are compared. */
async function forCode(
  records: FunctionRecords,
  module: string,
  found: readonly RecordData[],
  aside: Aside,
) {
  const shown: Record<string, unknown>[] = found.map(plain);
  const filled = new Set(
    shown.flatMap((record) =>
      Object.keys(record).filter((name) => {
        const value = record[name];
        return Array.isArray(value) && value.length > 0;
      }),
    ),
  );
  if (!filled.size) return shown;
  const lists = (await records.getModule(module)).fields.filter(({ apiName }) =>
    filled.has(apiName),
  );
  aside.types = Object.fromEntries(
    lists.flatMap((field) => (holdsRows(field) ? [] : [[field.apiName, field.dataType]])),
  );
  for (const record of shown)
    for (const field of lists.filter(holdsRows)) {
      const rows = subformRows(record[field.apiName]);
      if (rows.length)
        record[field.apiName] = rows.map((row) => ({
          ...row,
          [READ_KEY]: createHash("sha256")
            .update(rowKey(field, row))
            .digest("base64url")
            .slice(0, 12),
        }));
    }
  return shown;
}

/** Gives new rows an id, so that they are known again in the answer. */
function withRowIds(lists: readonly FieldDefinition[], input: Record<string, unknown>) {
  const result = { ...input };
  for (const { apiName } of lists)
    if (Array.isArray(input[apiName]))
      result[apiName] = input[apiName].map((row) =>
        isJsonObject(row) && (row.id == null || row.id === "") ? { ...row, id: randomUUID() } : row,
      );
  return result;
}

function lookupInput(field: FieldDefinition, value: unknown, path: string): unknown {
  if (field.subform && Array.isArray(value)) {
    const columns = subformColumns(field);
    return value.map((row, index) =>
      isJsonObject(row) ? lookupFields(columns, row, `${path}[${index}].`) : row,
    );
  }
  if (isMultiLookup(field) && Array.isArray(value))
    return value.map((ref, index) => lookupInput(singleLookup(field), ref, `${path}[${index}]`));
  if (field.dataType !== "lookup" && field.dataType !== "multi_module_lookup") return value;
  const ref = typeof value === "string" ? { id: value } : value;
  if (!isJsonObject(ref) || typeof ref.id !== "string" || Object.hasOwn(ref, "module"))
    return value;
  const targets = lookupTargetModules(field);
  if (targets.length !== 1)
    throw new ValidationError({
      [path]: [
        errorText(
          "functionLookupModule",
          "Specify the module together with the record ID for this lookup.",
        ),
      ],
    });
  return { ...ref, module: targets[0] };
}

function lookupFields(
  definitions: readonly FieldDefinition[],
  input: Record<string, unknown>,
  path = "",
): RecordInput {
  const result = { ...input };
  for (const field of definitions)
    if (!field.readOnly && field.masked?.open !== false && Object.hasOwn(input, field.apiName))
      result[field.apiName] = lookupInput(field, input[field.apiName], path + field.apiName);
  return result as RecordInput;
}

async function related(
  records: FunctionRecords,
  [, module, recordId, relatedModule, { field, page, perPage, fields: wanted }]: Extract<
    Request,
    ["related", ...unknown[]]
  >,
  aside: Aside,
) {
  await records.get(module, recordId);
  const metadata = await records.getModule(relatedModule);
  const candidates = metadata.fields.filter(
    (candidate) =>
      (candidate.dataType === "lookup" || isMultiLookup(candidate)) &&
      lookupTargetModules(candidate).includes(module),
  );
  const lookup = field ? candidates.find((item) => item.apiName === field) : candidates[0];
  if (!lookup || (!field && candidates.length > 1))
    throw new ValidationError({
      field: [
        candidates.length > 1 && !field
          ? errorText(
              "functionRelatedAmbiguous",
              "Several lookups point to this module. Specify the lookup field.",
            )
          : errorText("functionRelatedLookup", "Choose a lookup field that points to this module."),
      ],
    });
  const converted =
    relatedModule === "Leads" && lookup.apiName.startsWith("Converted_")
      ? (await records.listViews(relatedModule)).find(({ id }) => id === "converted-leads")
      : undefined;
  const view = converted ?? (await allView(records, relatedModule));
  const result = await records.list(relatedModule, {
    viewId: view.id,
    page,
    perPage,
    ...(wanted ? { fields: wanted } : {}),
    filters: { field: lookup.apiName, comparator: "equal", value: { module, id: recordId } },
  });
  return {
    records: await forCode(records, relatedModule, result.records, aside),
    more: result.moreRecords,
  };
}

async function perform(
  ctx: OrgContext,
  recordService: () => FunctionRecords | Promise<FunctionRecords>,
  tools: Partial<FunctionTools> | undefined,
  request: Request,
  functions: FunctionCalls | undefined,
  signal: AbortSignal | undefined,
  aside: Aside,
): Promise<unknown> {
  switch (request[0]) {
    case "getVariable":
      return tools?.getVariable?.(ctx, request[1]);
    case "setVariable":
      return tools?.setVariable?.(ctx, request[1], request[2]);
    case "query":
      return tools?.query?.(ctx, request[1], request[2]);
    case "invokeUrl":
      return tools?.invokeUrl?.(ctx, request[1]);
    case "raiseSignal":
      return tools?.raiseSignal?.(ctx, request[1]);
    case "users":
      return tools?.users?.(ctx);
    case "call": {
      const [, apiName, given] = request;
      const fn = await functions?.resolve(ctx, apiName);
      if (!fn)
        throw new NotFoundError(
          errorText("functionCallNotFound", `Function "${apiName}" was not found.`, { apiName }),
        );
      const { values, wrong } = argumentValues(fn.arguments, given);
      functions?.remember(values);
      if (wrong.length)
        throw new ValidationError(Object.fromEntries(wrong.map((key) => [key, ["type"]])));
      return {
        apiName: fn.apiName,
        code: fn.code,
        names: Object.keys(values),
        values: Object.values(values),
      };
    }
    case "get": {
      const records = await recordService();
      const record = await records.get(request[1], request[2]);
      return (await forCode(records, request[1], [record], aside))[0];
    }
    case "create":
    case "update": {
      const [operation, module] = request;
      const records = await recordService();
      const given = operation === "create" ? request[2] : request[3];
      const lists =
        operation === "update" && Object.values(given).some(Array.isArray)
          ? (await records.getModule(module)).fields.filter(holdsRows)
          : [];
      const input = withRowIds(lists, given);
      const values = functions
        ? lookupFields((await records.getModule(module, { forLookupWrite: true })).fields, input)
        : (input as RecordInput);
      const seen =
        operation === "update" ? (request[4]?.seen as RecordInput | null | undefined) : undefined;
      signal?.throwIfAborted();
      const record =
        operation === "create"
          ? await records.create(module, values)
          : await records.update(module, request[2], values, {
              ...(seen ? { seen } : {}),
              changes: (changed) => {
                aside.written = changed;
              },
            });
      return (await forCode(records, module, [record], aside))[0];
    }
    case "related":
      return related(await recordService(), request, aside);
    case "search": {
      const records = await recordService();
      const [, module, { where, match, fields: wanted, sort, page, perPage }] = request;
      const filters: Criteria | undefined = where.length
        ? { groupOperator: match === "any" ? "or" : "and", group: where as Criteria[] }
        : undefined;
      const { id: viewId } = await allView(records, module);
      const result = await records.list(module, {
        viewId,
        page,
        perPage,
        ...(filters ? { filters } : {}),
        ...(wanted ? { fields: wanted } : {}),
        ...(sort ? { sort } : {}),
      });
      return {
        records: await forCode(records, module, result.records, aside),
        more: result.moreRecords,
      };
    }
  }
}

/**
 * The only door between a function and the application. Every request is counted, read as data and
 * done by the ordinary record service of the person the run belongs to, whose access is looked up
 * again each time.
 */
export function recordGate(deps: {
  /** Null once the person may not run this any more. */
  person: () => Promise<OrgContext | null>;
  /** `quiet` when the write asked that no workflow rule follows it. */
  records: (ctx: OrgContext, quiet: boolean) => FunctionRecords;
  searchRecords?: (ctx: OrgContext) => FunctionRecords | Promise<FunctionRecords>;
  tools?: Partial<FunctionTools>;
  functions?: FunctionCalls;
  describeError: (ctx: OrgContext, error: AppError) => Promise<ErrorForCode>;
  limits?: FunctionLimits;
  track?: (ctx: OrgContext, request: Request, ok: boolean) => void;
}): RecordGate {
  const limits = deps.limits ?? FUNCTION_LIMITS;
  // The browser's client-code gate keeps its existing wire limit.
  const answerBytes = deps.functions ? limits.answerBytes : 1024 * 1024;
  const used = { calls: 0, writes: 0 };
  const functions = deps.functions;
  let requests = 0;
  // One gate serves one run. The page keeps its own for a script or widget, which gets a new gate
  // for every request.
  const lastRead = new LastRead();
  const refusal = async (ctx: OrgContext, code: string, reason: ErrorText) => ({
    error: { code, ...(await deps.describeError(ctx, new AppError("validation", reason))) },
  });
  /** Before the person is looked up for the request itself. */
  const unreadable = async (place?: string) => {
    const ctx = await deps.person().catch(broke);
    if (!ctx) throw new StopRunError("no_access");
    const reason = place
      ? errorText("codeRequestPlace", `The request cannot be read at "${place}".`, { place })
      : errorText("codeRequest", "The request cannot be read.");
    return JSON.stringify(await refusal(ctx, "invalid_request", reason));
  };
  const broke = (error: unknown): never => {
    if (isDatabaseFailure(error)) {
      gate.database = error;
      throw new StopRunError("engine_error");
    }
    throw error;
  };
  const gate: RecordGate = {
    used,
    changed: false,
    async call(text, signal = functions?.signal, depth) {
      const asked = lastRead.now();
      if (functions) await setImmediate();
      if (signal?.aborted) throw new StopRunError("interrupted");
      if (gate.database) throw new StopRunError("engine_error");
      if (used.calls >= limits.calls) throw new StopRunError("call_limit");
      used.calls++;
      let request: Request;
      try {
        const parsed = requestSchema.safeParse(clean(JSON.parse(text)));
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          return unreadable(issue?.path.join("."));
        }
        request = parsed.data;
      } catch (error) {
        if (!(error instanceof UnusableValueError || error instanceof SyntaxError)) throw error;
        return unreadable();
      }
      if ((request[0] === "call") !== (depth !== undefined)) return unreadable();
      if (
        !functions &&
        (request[0] === "related" ||
          request[0] === "users" ||
          request[0] === "call" ||
          (request[0] === "create" && request[3]) ||
          (request[0] === "update" && request[4]?.trigger) ||
          (request[0] === "search" && request[2].perPage > FUNCTION_LIMITS.perPage))
      )
        return unreadable();
      if (WRITES.has(request[0])) {
        used.writes++;
      }
      if (request[0] === "invokeUrl" && ++requests > CONNECTION_LIMITS.requestsPerRun)
        throw new StopRunError("call_limit");
      const ctx = await deps.person().catch(broke);
      if (signal?.aborted) throw new StopRunError("interrupted");
      if (!ctx) throw new StopRunError("no_access");
      if (WRITES.has(request[0]) || request[0] === "invokeUrl") gate.changed = true;
      const options =
        request[0] === "create" ? request[3] : request[0] === "update" ? request[4] : undefined;
      const quiet = options?.trigger?.length === 0;
      let ok = false;
      const aside: Aside = {};
      /** What the code gets: only that is remembered as read. */
      const done = async (asked: Request) => {
        try {
          const value = await perform(
            ctx,
            () =>
              request[0] === "search" && deps.searchRecords
                ? deps.searchRecords(ctx)
                : deps.records(ctx, quiet),
            deps.tools,
            asked,
            functions,
            signal,
            aside,
          );
          // Every value it ever had in this run: a replaced key may still open the other service.
          if (request[0] === "getVariable" || request[0] === "setVariable")
            functions?.remember({ [request[1]]: value });
          const answer = { value: value ?? null, ...aside };
          if (Buffer.byteLength(JSON.stringify(answer)) <= answerBytes) return answer;
          return refusal(
            ctx,
            "too_large",
            errorText(
              "codeAnswerSize",
              "The answer is too large. Ask for fewer records or fields.",
            ),
          );
        } catch (error) {
          return failed(error);
        }
      };
      const failed = async (error: unknown) => {
        if (signal?.aborted) throw new StopRunError("interrupted");
        if (isDatabaseFailure(error)) return broke(error);
        if (isAppError(error)) {
          const { message, fields: places } = await deps.describeError(ctx, error);
          // The log shows only the message, and code has no form that could mark its fields.
          const details = Object.entries(places ?? {}).map(
            ([place, problems]) => `${place}: ${problems.join(" ")}`,
          );
          return {
            error: {
              code: error.code,
              message: [message, ...details].join("\n"),
              ...(places ? { fields: places } : {}),
            },
          };
        }
        // Not the code's business: it may name files, tables or addresses.
        console.error("A record request of a function failed", error);
        return refusal(
          ctx,
          "internal",
          errorText("codeRequestFailed", "The request could not be done. Try again."),
        );
      };
      try {
        if (depth !== undefined && depth > limits.callDepth)
          throw new ValidationError(
            {},
            errorText(
              "functionCallDepth",
              `Functions can call one another up to ${limits.callDepth} levels deep.`,
              { depth: limits.callDepth },
            ),
          );
        const answer = await lastRead.ask(request, (sent) => done(sent as Request), asked);
        ok = "value" in answer;
        // The page of client code learns from it in the same way.
        return JSON.stringify(ok && !functions ? { ...answer, ...aside } : answer);
      } catch (error) {
        if (error instanceof StopRunError) throw error;
        return JSON.stringify(await failed(error));
      } finally {
        deps.track?.(ctx, request, ok);
      }
    },
  };
  return gate;
}
