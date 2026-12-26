import { type OrgContext, parseInput } from "@crm/core";
import type { ButtonPress } from "@crm/core/custom-actions";
import { type QueryResult, queryForCode } from "@crm/core/queries";
import { type OpenedComponent, openedFromSchema } from "@crm/core/ui-components";
import { z } from "zod";
import { getUiComponents } from "@/lib/ui-components";
import { customButtons } from "@/server/custom-actions/service";
import { answerQuery } from "@/server/developer/queries";

const openInput = z.object({
  from: openedFromSchema,
  record_id: z.string().min(1).max(100).nullish(),
  record_ids: z.array(z.string().min(1).max(100)).max(100).optional(),
  form: z.record(z.string(), z.unknown()).optional(),
});

export async function openComponent(ctx: OrgContext, body: unknown): Promise<OpenedComponent> {
  const input = parseInput(openInput, body);
  const { from } = input;
  if (from.kind === "web_tab") return getUiComponents().openWebTab(ctx, from.id);
  if (from.kind !== "button")
    return getUiComponents().openPlace(ctx, from.id, input.record_id ?? null);
  const press = (
    input.form
      ? { recordId: input.record_id ?? null, form: input.form }
      : { recordIds: input.record_ids ?? [] }
  ) as ButtonPress;
  const { componentId, texts } = await customButtons().openComponent(
    ctx,
    from.module,
    from.id,
    press,
  );
  return getUiComponents().openForButton(ctx, componentId, texts);
}

const queryInput = z.object({
  from: openedFromSchema,
  query: z.string().min(1).max(50),
  params: z
    .record(z.string().max(100), z.string().max(10_000))
    .refine((params) => Object.keys(params).length <= 20),
});

/** The text of the query stays on the server; the browser names it and gives the values. */
export async function answerComponentQuery(ctx: OrgContext, body: unknown): Promise<QueryResult> {
  const { from, query, params } = parseInput(queryInput, body);
  const stored = await getUiComponents().queryBehind(ctx, from, query);
  return answerQuery(ctx, await queryForCode(ctx, stored), params);
}
