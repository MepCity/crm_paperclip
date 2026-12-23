import { randomUUID } from "node:crypto";
import { activityParentIds, activityRules } from "../activities";
import { APPOINTMENTS } from "../booking";
import type { FieldValue, ModuleRecordReference } from "../contract";
import type { Tag } from "../tags";
import { TAG_CATALOGUE_CAPACITY, tagNameKey } from "../tags/policy";
import { attachmentParent } from "./attachments/hooks";
import { referenceId } from "./campaigns/hooks";
import type { FixtureHookContext } from "./hooks";
import { recordTags } from "./tags";

export interface ConvertedTargets {
  account: string | null;
  contact: string;
  deal: string | null;
}

const reference = (module: string, id: string): ModuleRecordReference => ({ module, id });

/** The person-side lead becomes the contact; an activity without a "related to" gains one. */
function moveActivities(leadId: string, targets: ConvertedTargets, ctx: FixtureHookContext) {
  const subject = targets.deal
    ? reference("Deals", targets.deal)
    : targets.account
      ? reference("Accounts", targets.account)
      : null;
  for (const module of Object.keys(activityRules)) {
    if (!ctx.registeredModules.includes(module)) continue;
    const records = ctx.moduleStore(module).records;
    for (const [id, record] of records) {
      const linked = activityParentIds("Leads", record).includes(leadId);
      const participants = convertedParticipants(record.fields.Participants, leadId, targets, ctx);
      if (!linked && !participants) continue;
      const fields: Record<string, FieldValue> = {
        ...record.fields,
        ...(participants ? { Participants: participants } : {}),
      };
      if (linked && module === APPOINTMENTS)
        fields.Appointment_For = reference("Contacts", targets.contact);
      else if (linked) {
        const who = attachmentParent(record.fields.Who_Id);
        const what = attachmentParent(record.fields.What_Id);
        if (!who || who.module === "Leads") fields.Who_Id = reference("Contacts", targets.contact);
        if (!what || what.module === "Leads") fields.What_Id = subject;
      }
      records.set(id, { id, fields });
    }
  }
}

/** Undefined when the lead is not invited, so untouched meetings keep their row. */
function convertedParticipants(
  value: FieldValue | undefined,
  leadId: string,
  targets: ConvertedTargets,
  ctx: FixtureHookContext,
): FieldValue | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value as unknown as { type?: string; id?: string | null }[];
  if (!rows.some((row) => row?.type === "lead" && row.id === leadId)) return undefined;
  const invited = rows.some((row) => row?.type === "contact" && row.id === targets.contact);
  const contact = ctx.moduleStore("Contacts").records.get(targets.contact)?.fields;
  return rows.flatMap((row) => {
    if (row?.type !== "lead" || row.id !== leadId) return [row];
    if (invited) return [];
    return [
      {
        ...row,
        type: "contact",
        id: targets.contact,
        ...(typeof contact?.Full_Name === "string" ? { name: contact.Full_Name } : {}),
      },
    ];
  }) as unknown as FieldValue;
}

/** Notes (with their own files) and record attachments keep their identity under the contact. */
function moveChildren(leadId: string, contactId: string, ctx: FixtureHookContext) {
  for (const module of ["Notes", "Attachments"]) {
    if (!ctx.registeredModules.includes(module)) continue;
    const records = ctx.moduleStore(module).records;
    for (const [id, record] of records) {
      const parent = attachmentParent(record.fields.Parent_Id);
      if (parent?.module === "Leads" && parent.id === leadId)
        records.set(id, {
          id,
          fields: { ...record.fields, Parent_Id: reference("Contacts", contactId) },
        });
    }
  }
}

/** A contact that is already a member keeps its own row and status. */
function moveCampaignMemberships(leadId: string, contactId: string, ctx: FixtureHookContext) {
  const records = ctx.moduleStore("Campaign_Members").records;
  const existing = new Set(
    [...records.values()]
      .filter((row) => referenceId(row.fields.Contact) === contactId)
      .map((row) => referenceId(row.fields.Campaign)),
  );
  for (const [id, row] of records) {
    if (referenceId(row.fields.Lead) !== leadId) continue;
    if (existing.has(referenceId(row.fields.Campaign))) records.delete(id);
    else
      records.set(id, {
        id,
        fields: { ...row.fields, Lead: null, Contact: reference("Contacts", contactId) },
      });
  }
}

/** Tag catalogues are per module: match by name, create the missing ones, keep existing links. */
function copyTags(leadId: string, targets: ConvertedTargets, ctx: FixtureHookContext) {
  const source = recordTags(ctx.moduleStore("Leads"), leadId);
  if (!source.length) return;
  for (const [module, id] of [
    ["Accounts", targets.account],
    ["Contacts", targets.contact],
    ["Deals", targets.deal],
  ] as const) {
    if (!id) continue;
    const store = ctx.moduleStore(module);
    const catalogue = new Map(store.tags);
    const links = new Set(store.tagLinks?.get(id));
    for (const tag of source) {
      let target: Tag | undefined = [...catalogue.values()].find(
        (candidate) => tagNameKey(candidate.name) === tagNameKey(tag.name),
      );
      if (!target) {
        // The lead keeps its own tags, so a full catalogue loses nothing.
        if (catalogue.size >= TAG_CATALOGUE_CAPACITY) continue;
        target = { ...tag, id: randomUUID(), module };
        catalogue.set(target.id, target);
      }
      links.add(target.id);
    }
    store.tags = catalogue;
    store.tagLinks = new Map(store.tagLinks).set(id, links);
  }
}

/** Runs inside the conversion's atomic write, after the targets exist. */
export function transferLeadRelations(
  leadId: string,
  targets: ConvertedTargets,
  ctx: FixtureHookContext,
): void {
  moveActivities(leadId, targets, ctx);
  moveChildren(leadId, targets.contact, ctx);
  moveCampaignMemberships(leadId, targets.contact, ctx);
  copyTags(leadId, targets, ctx);
}
