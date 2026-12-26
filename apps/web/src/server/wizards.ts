import { type OrgContext, parseInput } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { startValues } from "@crm/core/custom-actions";
import { NotFoundError } from "@crm/core/errors";
import { type QueryParams, type QueryValue, queryTextById } from "@crm/core/queries";
import type { FieldValue, ModuleMetadata, RecordInput } from "@crm/core/records";
import { type WizardForm, WizardService, wayFields, wizardReadableValues } from "@crm/core/wizards";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { decodeInput } from "@/lib/api/wire/codec";
import { getAutomation } from "@/lib/automation";
import { getWidgets } from "@/lib/client-code";
import { buttonFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { type WizardFormFields, wizardFormFields } from "@/modules/wizards/fields";
import { answerQuery } from "@/server/developer/queries";

/** The form of a module, split into what a wizard can place. */
export function wizardFieldsOf(metadata: ModuleMetadata): WizardFormFields {
  const form = resolveModuleScreenByApiName(metadata.apiName)?.form;
  if (!form) throw new NotFoundError();
  return wizardFormFields(metadata, form.rules, form.fallbackColumns);
}

let service: WizardService | undefined;

/** Wizards of an organization; records are written through the ordinary record service. */
export const getWizards = (): WizardService =>
  (service ??= new WizardService({
    assertManager: (ctx) => requireActionPermission(ctx, { admin: "moduleCustomization" }),
    async form(ctx, module): Promise<WizardForm> {
      const metadata = await getRecordService(ctx).getModule(module);
      const { layoutId, sections, companions, mandatory } = wizardFieldsOf(metadata);
      return {
        layoutId,
        companions,
        mandatory,
        fields: metadata.fields,
        placeable: sections.flatMap(({ fields }) => fields),
      };
    },
    profileId: async (ctx) => (await getAccessSnapshot(ctx)).profileId,
    records: (ctx) => getRecordService(ctx),
    follow: (ctx, save) => getAutomation().followWizard(ctx, save),
    async runFunction(ctx, module, call, target) {
      if (!call.functionId) throw new NotFoundError();
      const records = getRecordService(ctx, { channel: "functions" });
      const [metadata] = await Promise.all([
        records.getModule(module),
        target.id ? records.get(module, target.id) : null,
      ]);
      const names = new Set(
        metadata.fields.filter(({ masked }) => !masked).map(({ apiName }) => apiName),
      );
      const values = await startValues(
        ctx,
        { fields: async () => new Set(["id", ...names]) },
        module,
        { ...call, place: "edit" },
        [
          {
            id: target.id,
            fields: wizardReadableValues(names, metadata.fields, target.fields, new Set()),
          },
        ],
      );
      return buttonFunctions.run(ctx, {
        functionId: call.functionId,
        ...(target.id ? { record: { module, id: target.id } } : {}),
        values,
      });
    },
  }));

const text = (value: unknown) => (typeof value === "string" ? value : "");
const textOrNull = (value: unknown) => text(value) || null;
const bodyOf = (raw: unknown) =>
  (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;

/** Saves the record of a finished wizard from what the form sent. */
export async function submitWizard(ctx: OrgContext, wizardId: string, raw: unknown) {
  const body = bodyOf(raw);
  // The module of the wizard decides how the values are read; an unknown one is told by `submit`.
  const module = await getWizards().moduleOf(ctx, wizardId);
  const metadata = await getRecordService(ctx).getModule(module);
  return getWizards().submit(ctx, wizardId, {
    token: text(body.token),
    buttonId: text(body.button),
    recordId: textOrNull(body.record),
    values: decodeInput(body.values ?? {}, metadata),
  });
}

/** Keeps a half-filled form for the person who writes it. */
export function saveWizardDraft(ctx: OrgContext, raw: unknown) {
  const body = bodyOf(raw);
  return getWizards().saveDraft(
    ctx,
    {
      id: text(body.id),
      wizardId: text(body.wizard),
      recordId: textOrNull(body.record),
      screenId: text(body.screen),
    },
    bodyOf(body.values) as RecordInput,
  );
}

const toolInput = z.strictObject({
  kind: z.enum(["element", "button"]),
  screen: z.string().min(1).max(64),
  item: z.string().min(1).max(64),
  record: z.string().min(1).max(100).nullable(),
  values: z.record(z.string(), z.json()),
});

function queryScalar(value: FieldValue | undefined): QueryValue {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") return value;
  if ("id" in value && typeof value.id === "string") return value.id;
  return null;
}

export async function runWizardTool(ctx: OrgContext, wizardId: string, raw: unknown) {
  const input = parseInput(toolInput, raw);
  const service = getWizards();
  const { values } = input;
  if (input.kind === "button")
    return service.runCustomButton(ctx, wizardId, input.screen, input.item, input.record, values);

  const { wizard, screen, allowed, state, hidden, companions } = await service.readScreen(
    ctx,
    wizardId,
    input.screen,
    input.record,
    values,
  );
  const section = screen.sections.find(({ items }) => items.some(({ id }) => id === input.item));
  const item = section?.items.find(({ id }) => id === input.item);
  if (!section || state.hiddenSections.has(section.id) || !item) throw new NotFoundError();
  const { module } = wizard;
  const external = getRecordService(ctx, { channel: "external" });
  const [{ fields }] = await Promise.all([
    external.getModule(module),
    input.record ? external.get(module, input.record) : null,
  ]);
  if (item.kind === "widget" && !state.hiddenWidgets.has(item.id)) {
    if ((await getWidgets().open(ctx, item.widgetId)).type !== "wizard") throw new NotFoundError();
    const current = wizardReadableValues(
      wayFields([screen], companions),
      fields,
      state.values,
      hidden,
    );
    return { values: current };
  }
  if (item.kind !== "query") throw new NotFoundError();
  const readable = wizardReadableValues(allowed, fields, state.values, hidden);
  const names = new Set(fields.filter(({ masked }) => !masked).map(({ apiName }) => apiName));
  const params: QueryParams = Object.fromEntries(
    Object.entries(item.parameters).map(([name, bound]) => {
      if (bound.kind === "text") return [name, bound.text];
      if (!names.has(bound.field) || hidden.has(bound.field)) throw new NotFoundError();
      const value = readable[bound.field];
      return [name, Array.isArray(value) ? value.map(queryScalar) : queryScalar(value)];
    }),
  );
  const started = performance.now();
  const query = await queryTextById(ctx, item.queryId);
  const result = await answerQuery(ctx, query, params);
  return { ...result, milliseconds: Math.round(performance.now() - started) };
}
