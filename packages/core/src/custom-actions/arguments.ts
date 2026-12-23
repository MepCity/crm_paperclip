import { sql } from "drizzle-orm";
import { z } from "zod";
import { errorText, ValidationError } from "../errors";
import { isFunctionAdmin } from "../functions";
import { type FunctionArgument, fitsArgument, MAX_ARGUMENTS } from "../functions/model";
import { toArgument } from "../functions/values";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { argumentSources, type ButtonPlace } from "./limits";
import type { ActionSource } from "./store";

/** What an argument of a function starts with when its button is pressed. */
export type ArgumentFrom =
  | { kind: "value"; value: unknown }
  /** A field of the record or form; `id` is the id. Of several records, the values of all. */
  | { kind: "field"; field: string }
  | { kind: "record" };
export interface ButtonArgument {
  name: string;
  from: ArgumentFrom;
}

export const argumentsInput = z
  .array(
    z.strictObject({
      name: z.string().min(1).max(50),
      from: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("value"), value: z.json() }),
        z.strictObject({ kind: z.literal("field"), field: z.string().min(1).max(100) }),
        z.strictObject({ kind: z.literal("record") }),
      ]),
    }),
  )
  .max(MAX_ARGUMENTS)
  .refine((list) => new Set(list.map(({ name }) => name)).size === list.length);

interface Call {
  place: ButtonPlace;
  functionId: string | null;
  functionArguments: readonly ButtonArgument[];
}

/** jsonb returns keys in an order of its own. */
const callText = ({ place, functionId, functionArguments }: Call) =>
  JSON.stringify([
    place,
    functionId,
    [...functionArguments]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, from }) => [
        name,
        from.kind,
        from.kind === "value" ? from.value : from.kind === "field" ? from.field : null,
      ]),
  ]);

const wrong = (key: string, message: string) =>
  new ValidationError({ functionId: [errorText(key, message)] });

/**
 * Whether the button may run this function this way. Only administrators connect functions; whoever
 * else may set up buttons can change the rest of a button and leaves its function as it is.
 */
export async function checkFunction(
  tx: Transaction,
  ctx: OrgContext,
  source: Pick<ActionSource, "fields">,
  module: string,
  call: Call,
  before: Call | null,
): Promise<void> {
  const kept = before !== null && callText(before) === callText(call);
  if (!kept && !(await isFunctionAdmin(ctx)))
    throw wrong(
      "buttonFunctionAdmin",
      "Only administrators can choose what function a button runs.",
    );
  // The lock keeps the function as it is until the button names it.
  const { rows } = await tx.execute(sql`SELECT category, arguments FROM functions
    WHERE organization_id = ${ctx.orgId} AND id = ${call.functionId} FOR KEY SHARE`);
  if (rows[0]?.category !== "button")
    throw wrong("buttonFunction", "This function does not exist any more.");
  if (kept) return;
  const list = rows[0].arguments as FunctionArgument[];
  const fields = await source.fields(ctx, module);
  const fits = call.functionArguments.every(({ name, from }) => {
    const argument = list.find((candidate) => candidate.name === name);
    if (!argument) return false;
    if (from.kind === "value") return fitsArgument(argument.type, from.value);
    const sources = argumentSources(call.place, argument.type);
    return from.kind === "record" ? sources.record : sources.fields && fields.has(from.field);
  });
  if (!fits)
    throw wrong(
      "buttonFunctionArguments",
      "A value does not fit the function. Check where its arguments come from.",
    );
}

/** The functions buttons can run now. */
export const buttonFunctionIds = (ctx: OrgContext): Promise<ReadonlySet<string>> =>
  withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT id FROM functions WHERE organization_id = ${ctx.orgId} AND category = 'button'`,
    );
    return new Set(rows.map((row) => String(row.id)));
  });

/** The values the arguments start with. One the function no longer has is left out. */
export async function startValues(
  ctx: OrgContext,
  source: Pick<ActionSource, "fields">,
  module: string,
  { place, functionId, functionArguments }: Call,
  records: readonly { id: string | null; fields: Readonly<Record<string, unknown>> }[],
): Promise<Record<string, unknown>> {
  if (!functionArguments.length) return {};
  const [list, fields] = await Promise.all([
    withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`SELECT arguments FROM functions
        WHERE organization_id = ${ctx.orgId} AND id = ${functionId}`);
      return (rows[0]?.arguments ?? []) as FunctionArgument[];
    }),
    source.fields(ctx, module),
  ]);
  const startValue = (type: FunctionArgument["type"], from: ArgumentFrom): unknown => {
    if (from.kind === "value") return from.value;
    const [first] = records;
    if (from.kind === "record") return first?.id ? { module, id: first.id } : null;
    // A field that was deleted since then has no value.
    const values = fields.has(from.field)
      ? records.map(({ id, fields: row }) => (from.field === "id" ? id : row[from.field]))
      : [];
    if (place !== "mass") return toArgument(type, values[0]);
    if (type === "list") return values.map((value) => value ?? null);
    return values.map((value) => toArgument("string", value) ?? "").join(",");
  };
  return Object.fromEntries(
    functionArguments.flatMap(({ name, from }) => {
      const argument = list.find((candidate) => candidate.name === name);
      return argument ? [[name, startValue(argument.type, from)]] : [];
    }),
  );
}
