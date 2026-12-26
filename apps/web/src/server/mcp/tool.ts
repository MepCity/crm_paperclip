import { type OrgContext, storedNames, userNameMap } from "@crm/core";
import { isAppError, ValidationError } from "@crm/core/errors";
import type { McpAccess } from "@crm/core/mcp/catalogue";
import type { z } from "zod";
import { encodeError } from "@/lib/api/wire/errors";
import { getRecordService } from "@/lib/records";

/** Characters of one answer. A model pays for each of them, and clients cut longer answers off. */
export const ANSWER_LIMIT = 60_000;

/** What a tool works with. Everything in it has the rights of the person and nothing more. */
export interface ToolContext {
  ctx: OrgContext;
  records: ReturnType<typeof getRecordService>;
  /** Names of the people of the organization, read once per call. */
  names(): Promise<ReadonlyMap<string, string>>;
}

export interface McpTool<Input extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  /** For the model: what it answers and when to take another tool. */
  description: string;
  /** `execute` for a tool that changes anything; scope and right are asked for it alone. */
  access: McpAccess;
  /** For a tool that changes something, what clients may tell the person before they allow a call. */
  effect?: {
    /** It can overwrite or take away what is there. */
    destructive: boolean;
    /** The same call once more changes nothing further. */
    idempotent: boolean;
  };
  input: Input;
  /** Definitions and source code can need more room than a record answer. */
  answerLimit?: number;
  run(tools: ToolContext, input: z.output<Input>): Promise<unknown>;
  /** The module a call is about, for the page of the API usage. */
  module?(input: z.output<Input>): string | undefined;
}

/** What one server of the catalogue consists of: one file under `servers/` each. */
export interface ServerTools {
  /** For models: what the server does, in a sentence or two. */
  about: string;
  /** In the order clients get them, which stays the same from call to call. */
  tools: readonly McpTool[];
}

/** Keeps the type of the input between schema and `run`; the lists of a server do not need it. */
export const defineTool = <Input extends z.ZodObject>(tool: McpTool<Input>): McpTool =>
  tool as unknown as McpTool;

/** What clients read: people have their stored names, not the order the person chose for the screens. */
export function toolContext(person: OrgContext): ToolContext {
  const ctx = storedNames(person);
  let names: Promise<ReadonlyMap<string, string>> | undefined;
  return {
    ctx,
    records: getRecordService(ctx),
    names: () => {
      names ??= userNameMap(ctx);
      return names;
    },
  };
}

/** The answer as text. One that is too long is refused with a way out, never cut in the middle. */
export function answerText(answer: unknown, limit = ANSWER_LIMIT): string {
  const text = JSON.stringify(answer);
  if (text.length > limit)
    throw new ValidationError(
      {},
      `The answer has ${text.length} characters, ${limit} are allowed. Ask for fewer fields or fewer records.`,
    );
  return text;
}

/**
 * What a tool that changes something answers. The change is stored by then, so an answer that is too
 * long is no error: whoever is told of a failure does it again.
 */
export function changedText(answer: unknown, limit = ANSWER_LIMIT): string {
  const text = JSON.stringify(answer);
  const saved = answer && typeof answer === "object" ? answer : {};
  return text.length > limit
    ? JSON.stringify({
        ...("id" in saved && typeof saved.id === "string" ? { id: saved.id } : {}),
        ...("revision" in saved && ["number", "string"].includes(typeof saved.revision)
          ? { revision: saved.revision }
          : {}),
        done: true,
        note: "The change is stored. Its answer is too long to show; read the records to see them.",
      })
    : text;
}

/**
 * As many rows as fit, and whether some were left out. `rest` is what stands beside them in the
 * answer.
 */
export function fittingRows<T>(rows: readonly T[], reserved = 2_000): { rows: T[]; cut: boolean } {
  let size = reserved;
  const fitting: T[] = [];
  for (const row of rows) {
    size += JSON.stringify(row).length + 1;
    if (size > ANSWER_LIMIT) break;
    fitting.push(row);
  }
  return { rows: fitting, cut: fitting.length < rows.length };
}

/** The words that forms show beside marked fields say nothing to a program that sees no form. */
export const messageOf = ({ message }: { message: string }): string =>
  message === "Check the highlighted fields." ? "Correct what is named here." : message;

/** A refusal in words that say what to change; null for a fault of ours, which stays in the log. */
export function refusalText(error: unknown): string | null {
  const { status, body } = encodeError(error);
  if (status === 500) return null;
  const fields = isAppError(error) ? Object.entries(body.details.fields ?? {}) : [];
  return [messageOf(body), ...fields.map(([name, texts]) => `${name}: ${texts.join(" ")}`)].join(
    "\n",
  );
}
