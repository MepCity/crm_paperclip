import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type { FieldValue, ModuleMetadata, RecordData, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import {
  isWizardModule,
  screenFields,
  type Wizard,
  type WizardDefinition,
  type WizardDraft,
  type WizardDraftRow,
  type WizardForm,
  WizardService,
} from "@crm/core/wizards";
import { requireActionPermission } from "@/lib/access/action-guard";
import { decodeInput } from "@/lib/api/wire/codec";
import { getAutomation } from "@/lib/automation";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getRecordService } from "@/lib/records";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { type WizardFormFields, wizardFormFields } from "@/modules/wizards/fields";
import { recordName } from "./record-name";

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

/** Why the form is not the wizard that was asked for. */
export type WizardTrouble = "gone" | "layout_gone" | "draft_gone" | "draft_record";

/** What the record form gets to know about wizards when it opens. */
export interface WizardUse {
  /** What this person can switch to, besides the standard form. */
  offered: { id: string; name: string }[];
  profileId: string;
  /** The wizard to show; null is the standard form. */
  wizard: { id: string; name: string; definition: WizardDefinition } | null;
  draft: { id: string; screenId: string; values: Record<string, FieldValue> } | null;
  trouble: WizardTrouble | null;
  /** Fields it asks that the module itself no longer has, whoever looks. */
  gone: string[];
}

/**
 * Fields of a wizard that nobody has any more. One that only this person's profile hides is left
 * out in silence, like on the ordinary form.
 */
async function missingFields(
  ctx: OrgContext,
  { definition }: Wizard,
  metadata: ModuleMetadata,
): Promise<string[]> {
  const mine = new Set(metadata.fields.map(({ apiName }) => apiName));
  const absent = definition.screens.flatMap(screenFields).filter((name) => !mine.has(name));
  if (!absent.length) return [];
  const whole = await createFixtureRecordService(ctx, {
    system: true,
    schema: getCustomizationCoordinator(),
  }).getModule(metadata.apiName);
  const all = new Set(whole.fields.map(({ apiName }) => apiName));
  return [...new Set(absent)].filter((name) => !all.has(name));
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Which wizard a create or edit page opens with: the one in the address, the one of the draft,
 * the one a record was written with, or the one the profile starts with.
 */
export async function loadWizardUse(
  ctx: OrgContext,
  module: string,
  recordId: string | undefined,
  params: Readonly<Record<string, string | string[] | undefined>>,
): Promise<WizardUse | undefined> {
  if (!isWizardModule(module)) return undefined;
  const wizards = getWizards();
  const offered = await wizards.offered(ctx, module);
  const asked = one(params.wizard);
  const askedDraft = one(params.draft);
  const { profileId } = await getAccessSnapshot(ctx);
  const use: WizardUse = {
    offered: offered.map(({ id, name }) => ({ id, name })),
    profileId,
    wizard: null,
    draft: null,
    trouble: null,
    gone: [],
  };
  const choose = async (id: string | null, wanted: boolean): Promise<Wizard | undefined> => {
    const wizard = offered.find((other) => other.id === id);
    if (!wizard) {
      if (id && wanted) use.trouble = "gone";
      return undefined;
    }
    const metadata = await getRecordService(ctx).getModule(module);
    if (wizard.layoutId !== wizardFieldsOf(metadata).layoutId) {
      use.trouble = "layout_gone";
      return undefined;
    }
    use.wizard = { id: wizard.id, name: wizard.name, definition: wizard.definition };
    use.gone = await missingFields(ctx, wizard, metadata);
    return wizard;
  };
  if (askedDraft) {
    let draft: WizardDraft;
    try {
      draft = await wizards.draft(ctx, askedDraft);
    } catch (error) {
      if (!isAppError(error)) throw error;
      return { ...use, trouble: "draft_gone" };
    }
    // A draft is opened on the page of its own record.
    if ((draft.recordId ?? undefined) !== recordId) return { ...use, trouble: "draft_record" };
    if (await choose(draft.wizardId, true))
      use.draft = {
        id: draft.id,
        screenId: draft.screenId,
        values: draft.values as Record<string, FieldValue>,
      };
    return use;
  }
  if (asked === "standard") return use;
  if (asked) await choose(asked, true);
  // An edit that a record action started writes a set of fields of its own.
  else if (recordId) {
    if (!one(params.intent)) await choose(await wizards.writtenWith(ctx, module, recordId), false);
  } else await choose(await wizards.startsWith(ctx, module), false);
  return use;
}

/** A draft as its writer's list shows it. */
export interface WizardDraftItem extends Omit<WizardDraftRow, "values"> {
  name: string;
}

/** The drafts of this person in one module; undefined where the module has no wizards. */
export async function loadWizardDrafts(
  ctx: OrgContext,
  module: string,
): Promise<WizardDraftItem[] | undefined> {
  if (!isWizardModule(module)) return undefined;
  const records = getRecordService(ctx);
  const nameOf = (fields: RecordInput) => recordName(module, { id: "", fields } as RecordData, "");
  return Promise.all(
    (await getWizards().drafts(ctx, module)).map(async ({ values, ...draft }) => {
      // A change draft holds only what was changed; the record knows its own name.
      const record =
        draft.recordId && !nameOf(values)
          ? await records.get(module, draft.recordId).catch(() => null)
          : null;
      return { ...draft, name: nameOf(values) || nameOf(record?.fields ?? {}) };
    }),
  );
}
