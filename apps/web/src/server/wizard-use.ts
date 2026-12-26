import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { isAppError } from "@crm/core/errors";
import type { FieldValue, ModuleMetadata } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import {
  isWizardModule,
  screenFields,
  type Wizard,
  type WizardDefinition,
  type WizardDraft,
  WizardService,
} from "@crm/core/wizards";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getRecordService } from "@/lib/records";
import { layoutIdOf } from "@/modules/wizards/fields";

const notHere = async (): Promise<never> => {
  throw new Error("Wizards are set up and submitted with getWizards().");
};
let service: WizardService | undefined;
/**
 * Only for choosing a wizard, which asks for no form: the rules of the forms are in the registry,
 * and a page that reaches it brings the screens of every module to the browser.
 */
const chosen = (): WizardService =>
  (service ??= new WizardService({
    assertManager: notHere,
    form: notHere,
    profileId: async (ctx) => (await getAccessSnapshot(ctx)).profileId,
    records: (ctx) => getRecordService(ctx),
    follow: notHere,
  }));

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
  const wizards = chosen();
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
    if (wizard.layoutId !== layoutIdOf(metadata.apiName)) {
      use.trouble = "layout_gone";
      return undefined;
    }
    use.wizard = {
      id: wizard.id,
      name: wizard.name,
      definition: {
        ...wizard.definition,
        screens: wizard.definition.screens.map((screen) => ({
          ...screen,
          sections: screen.sections.map((section) => ({
            ...section,
            items: section.items.map((item) =>
              item.kind === "query"
                ? {
                    ...item,
                    parameters: Object.fromEntries(
                      Object.entries(item.parameters).filter(
                        ([, binding]) => binding.kind === "field",
                      ),
                    ),
                  }
                : item,
            ),
          })),
          buttons: screen.buttons.map(
            ({ functionCall, customActions: _customActions, ...button }) => ({
              ...button,
              ...(functionCall && { functionCall: { functionId: null, functionArguments: [] } }),
            }),
          ),
        })),
      },
    };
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
