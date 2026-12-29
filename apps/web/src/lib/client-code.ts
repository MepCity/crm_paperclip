import { type OrgContext, parseEnv } from "@crm/core";
import { catalogueNameOf, getAccessSnapshot, throughChannel } from "@crm/core/access";
import type { ApiApplication } from "@crm/core/api-usage";
import { CLIENT_CODE_LIMITS, ClientScripts, StaticResources, Widgets } from "@crm/core/client-code";
import { CommandWindow } from "@crm/core/command-window";
import { errorText, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { recordGate } from "@crm/core/functions";
import { requestTrusted } from "@crm/core/security";
import { z } from "zod";
import { describeError } from "./functions";
import { getRecordService } from "./records";

let scripts: ClientScripts | undefined;

export const getClientScripts = (): ClientScripts =>
  (scripts ??= new ClientScripts({
    fields: async (ctx, module) =>
      (await getRecordService(ctx).getModule(module)).fields.map(({ apiName }) => apiName),
  }));

let commandWindow: CommandWindow | undefined;
export const getCommandWindow = (): CommandWindow =>
  (commandWindow ??= new CommandWindow(getClientScripts()));

const resources = new StaticResources();
export const getStaticResources = (): StaticResources => resources;

const widgets = new Widgets({
  module: (ctx, module) => getRecordService(ctx).getModule(module),
  origin: () => new URL(parseEnv(process.env).APP_URL).origin,
});
export const getWidgets = (): Widgets => widgets;

const WINDOW_MS = 60_000;
const turns = new Map<string, number[]>();

/** Counts what the code in somebody's browser asks for; throws when it is too much. */
export function takeTurn({ orgId, userId }: OrgContext, what: "calls" | "files" = "calls"): void {
  const now = Date.now();
  const key = `${what}:${orgId}:${userId}`;
  const recent = (turns.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= CLIENT_CODE_LIMITS[`${what}PerMinute`])
    throw new ForbiddenError(
      errorText("clientCodeBusy", "Scripts and widgets asked for too much. Try again in a minute."),
    );
  recent.push(now);
  turns.delete(key);
  turns.set(key, recent);
  // The oldest entry belongs to whoever was quiet the longest.
  if (turns.size > 10_000) turns.delete(turns.keys().next().value ?? "");
}

const sourceSchema = z.strictObject({ kind: z.enum(["script", "widget"]), id: z.uuid() });
const callSchema = z.strictObject({
  source: sourceSchema,
  request: z.array(z.unknown()).min(1).max(4),
});

/** Code that was switched off since the page was opened gets no answer any more. */
export async function assertRuns(
  ctx: OrgContext,
  source: z.infer<typeof sourceSchema>,
  attributeUsage?: (application: ApiApplication) => void,
): Promise<void> {
  const runs =
    source.kind === "script"
      ? await getClientScripts().running(ctx, source.id)
      : await getWidgets()
          .open(ctx, source.id)
          .catch((error) => {
            if (error instanceof NotFoundError) return null;
            throw error;
          });
  if (!runs)
    throw new ForbiddenError(
      errorText("clientCodeOff", "This script or widget has been switched off."),
    );
  attributeUsage?.({ id: `${source.kind}:${runs.id}`, name: runs.name });
}

/** Does one request with the rights of the signed-in person. */
export async function answerCall(
  ctx: OrgContext,
  raw: unknown,
  attributeUsage?: (application: ApiApplication) => void,
): Promise<unknown> {
  const parsed = callSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError({ request: ["invalid"] });
  const { source, request } = parsed.data;
  await assertRuns(ctx, source, attributeUsage);
  takeTurn(ctx);
  const gate = recordGate({
    person: async () => ctx,
    records: (person) => getRecordService(person),
    // A widget has its own list of addresses; a script goes out through here, to trusted ones.
    ...(source.kind === "script" ? { tools: { invokeUrl: requestTrusted } } : {}),
    describeError,
  });
  return JSON.parse(await throughChannel("external", () => gate.call(JSON.stringify(request))));
}

/**
 * What the page must not tell its scripts: it shows more than somebody's code may get. Names the
 * fields and, of the records this person may see, those whose processing is stopped.
 */
export async function keptBack(
  ctx: OrgContext,
  module: string | null,
): Promise<{ fields: string[]; records: string[] }> {
  if (!module) return { fields: [], records: [] };
  const seen = getRecordService(ctx);
  const { fields } = await seen.getModule(module);
  return throughChannel("external", async () => {
    const { withheld, held, masks } = await getAccessSnapshot(ctx);
    const masked = masks?.get(catalogueNameOf(module));
    const known =
      withheld?.size || masked
        ? new Set((await getRecordService(ctx).getModule(module)).fields.map((f) => f.apiName))
        : null;
    const stopped = held?.get(module);
    const records: string[] = [];
    // `seen` was opened before this way out began, so it still knows the records.
    for (const record of stopped ? await seen.scan(module, { ids: stopped }) : [])
      if (record) records.push(record.id);
    return {
      fields: known
        ? fields.flatMap(({ apiName }) =>
            known.has(apiName) && !masked?.has(apiName) ? [] : [apiName],
          )
        : [],
      records,
    };
  });
}
