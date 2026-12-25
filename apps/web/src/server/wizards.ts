import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import type { ModuleMetadata, RecordInput } from "@crm/core/records";
import { type WizardForm, WizardService } from "@crm/core/wizards";
import { requireActionPermission } from "@/lib/access/action-guard";
import { decodeInput } from "@/lib/api/wire/codec";
import { getAutomation } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { type WizardFormFields, wizardFormFields } from "@/modules/wizards/fields";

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
  }));

const text = (value: unknown) => (typeof value === "string" ? value : "");
const textOrNull = (value: unknown) => text(value) || null;
const bodyOf = (raw: unknown) =>
  (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;

/** Saves the record of a finished wizard from what the form sent. */
export async function submitWizard(
  ctx: OrgContext,
  wizardId: string,
  raw: unknown,
): Promise<{ id: string }> {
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
