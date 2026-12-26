import { z } from "zod";
import { CONNECTION_LIMITS } from "../connections/model";
import { isDatabaseFailure } from "../database-failure";
import { type AppError, isAppError } from "../errors";
import type { Criteria, RecordData, RecordInput, RecordService } from "../records/contract";
import type { OrgContext } from "../tenancy/types";
import { allView } from "../transfer/import";
import { FUNCTION_LIMITS, type FunctionLimits } from "./limits";
import { StopRunError } from "./sandbox";
import { clean, UnusableValueError } from "./values";

/** The part of the ordinary record service a function reaches, bound to one person. */
export type FunctionRecords = Pick<
  RecordService,
  "getModule" | "listViews" | "list" | "get" | "create" | "update"
>;

const name = z.string().min(1).max(100);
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
    .union([10, 20, 30, 40, 50, 100].map((size) => z.literal(size)))
    .default(FUNCTION_LIMITS.perPage),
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
  z.tuple([z.literal("create"), name, fields]),
  z.tuple([z.literal("update"), name, id, fields]),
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
}

export interface ErrorForCode {
  message: string;
  fields?: Record<string, string[]>;
}
const WRITES = new Set(["create", "update", "setVariable", "raiseSignal"]);
export interface RecordGate {
  call: (request: string) => Promise<string>;
  used: { calls: number; writes: number };
  /** Values the code read under a secret name: its log and result must not show them. */
  secrets: Record<string, unknown[]>;
  /** Whether it asked for anything that stays: a write or a call to another service. */
  changed: boolean;
  /** The database failure that stopped the run; the code is not told and cannot go on. */
  database?: unknown;
}

/** `$access` says what the person may do, not what the record holds. */
const plain = ({ id: recordId, fields: values }: RecordData) => ({ id: recordId, ...values });

async function perform(
  ctx: OrgContext,
  records: FunctionRecords,
  tools: Partial<FunctionTools> | undefined,
  request: Request,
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
    case "get":
      return plain(await records.get(request[1], request[2]));
    case "create":
      return plain(await records.create(request[1], request[2] as RecordInput));
    case "update":
      return plain(await records.update(request[1], request[2], request[3] as RecordInput));
    case "search": {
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
      return { records: result.records.map(plain), more: result.moreRecords };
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
  records: (ctx: OrgContext) => FunctionRecords;
  tools?: Partial<FunctionTools>;
  describeError: (ctx: OrgContext, error: AppError) => Promise<ErrorForCode>;
  limits?: FunctionLimits;
  track?: (ctx: OrgContext, request: Request, ok: boolean) => void;
}): RecordGate {
  const limits = deps.limits ?? FUNCTION_LIMITS;
  const used = { calls: 0, writes: 0 };
  const secrets: Record<string, unknown[]> = {};
  let requests = 0;
  const refusal = (code: string, message: string) => JSON.stringify({ error: { code, message } });
  const broke = (error: unknown): never => {
    if (isDatabaseFailure(error)) {
      gate.database = error;
      throw new StopRunError("engine_error");
    }
    throw error;
  };
  const gate: RecordGate = {
    used,
    secrets,
    changed: false,
    async call(text) {
      if (gate.database) throw new StopRunError("engine_error");
      if (used.calls >= limits.calls) throw new StopRunError("call_limit");
      used.calls++;
      let request: Request;
      try {
        const parsed = requestSchema.safeParse(clean(JSON.parse(text)));
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          const place = issue?.path.join(".");
          return refusal(
            "invalid_request",
            `The request cannot be read${place ? ` at "${place}"` : ""}.`,
          );
        }
        request = parsed.data;
      } catch (error) {
        if (!(error instanceof UnusableValueError || error instanceof SyntaxError)) throw error;
        return refusal("invalid_request", "The request cannot be read.");
      }
      if (WRITES.has(request[0])) {
        if (used.writes >= limits.writes) throw new StopRunError("call_limit");
        used.writes++;
      }
      if (request[0] === "invokeUrl" && ++requests > CONNECTION_LIMITS.requestsPerRun)
        throw new StopRunError("call_limit");
      const ctx = await deps.person().catch(broke);
      if (!ctx) throw new StopRunError("no_access");
      if (WRITES.has(request[0]) || request[0] === "invokeUrl") gate.changed = true;
      let ok = false;
      try {
        const value = await perform(ctx, deps.records(ctx), deps.tools, request);
        // Every value it ever had in this run: a replaced key may still open the other service.
        if (request[0] === "getVariable" || request[0] === "setVariable")
          secrets[request[1]] = [...(secrets[request[1]] ?? []), value];
        const answer = JSON.stringify({ value: value ?? null });
        ok = Buffer.byteLength(answer) <= limits.answerBytes;
        return ok
          ? answer
          : refusal("too_large", "The answer is too large. Ask for fewer records or fields.");
      } catch (error) {
        if (isDatabaseFailure(error)) return broke(error);
        if (isAppError(error)) {
          const { message, fields: places } = await deps.describeError(ctx, error);
          // The log shows only the message, and code has no form that could mark its fields.
          const details = Object.entries(places ?? {}).map(
            ([place, problems]) => `${place}: ${problems.join(" ")}`,
          );
          return JSON.stringify({
            error: {
              code: error.code,
              message: [message, ...details].join("\n"),
              ...(places ? { fields: places } : {}),
            },
          });
        }
        // Not the code's business: it may name files, tables or addresses.
        console.error("A record request of a function failed", error);
        return refusal("internal", "The request could not be done. Try again.");
      } finally {
        deps.track?.(ctx, request, ok);
      }
    },
  };
  return gate;
}
