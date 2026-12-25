import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { RecordData, RecordInput } from "@crm/core/records";
import { isWizardModule, type WizardDraftRow, wizardDrafts } from "@crm/core/wizards";
import { getRecordService } from "@/lib/records";
import { recordName } from "./record-name";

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
  const { profileId } = await getAccessSnapshot(ctx);
  const drafts = await wizardDrafts(ctx, module, profileId);
  const records = getRecordService(ctx);
  const nameOf = (fields: RecordInput) => recordName(module, { id: "", fields } as RecordData, "");
  return Promise.all(
    drafts.map(async ({ values, ...draft }) => {
      // A change draft holds only what was changed; the record knows its own name.
      const record =
        draft.recordId && !nameOf(values)
          ? await records.get(module, draft.recordId).catch(() => null)
          : null;
      return { ...draft, name: nameOf(values) || nameOf(record?.fields ?? {}) };
    }),
  );
}
