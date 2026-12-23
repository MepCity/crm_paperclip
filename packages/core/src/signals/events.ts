import { APPOINTMENTS } from "../records/booking";
import { recordComments } from "../records/comments";
import type { FieldValue, RecordData } from "../records/contract";
import { isJsonObject } from "../records/json";
import type { RecordWriteEvent, RecordWriteObserver } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import type { BuiltInSignal } from "./model";

export interface RecordKey {
  module: string;
  id: string;
}
/** A signal that is about to be stored. */
export interface SignalDraft {
  source: BuiltInSignal;
  /** The same event always has the same key. */
  key: string;
  record: RecordKey;
  cause?: RecordKey | undefined;
  /** `Module.Field` of the values that the signal gives away. */
  fields?: readonly string[];
  /** Who did it; they do not hear of it. Null for a customer or the system. */
  actorUserId?: string | null;
  raisedAt?: Date;
}

const refOf = (value: FieldValue | undefined, module?: string): RecordKey | null => {
  if (!isJsonObject(value) || typeof value.id !== "string") return null;
  const target = typeof value.module === "string" ? value.module : module;
  return target ? { module: target, id: value.id } : null;
};

type Found = Pick<SignalDraft, "source" | "record" | "cause" | "fields">;

/** The record a signal belongs to: the first link that is set, otherwise the record itself. */
function about(
  module: string,
  record: RecordData,
  links: readonly (readonly [field: string, module?: string])[],
): Pick<Found, "record" | "cause"> & { link: string[] } {
  const own = { module, id: record.id };
  for (const [field, target] of links) {
    const ref = refOf(record.fields[field], target);
    if (ref) return { record: ref, cause: own, link: [`${module}.${field}`] };
  }
  return { record: own, link: [] };
}

const became = (
  { record, previous }: Pick<RecordWriteEvent, "record" | "previous">,
  field: string,
  value: string,
) => record.fields[field] === value && previous?.fields[field] !== value;

/** What a write says about a customer. Reads only the event, so ordinary writes cost nothing. */
export function signalsOfWrite(event: RecordWriteEvent): Found[] {
  const { module, kind, record, previous } = event;
  const found = (
    source: BuiltInSignal,
    links: Parameters<typeof about>[2],
    ...fields: string[]
  ): Found => {
    const { link, ...place } = about(module, record, links);
    return { source, ...place, fields: [...link, ...fields.map((name) => `${module}.${name}`)] };
  };
  switch (module) {
    case "Calls":
      return became(event, "Call_Type", "Missed")
        ? [found("call_missed", [["Who_Id", "Contacts"], ["What_Id"]], "Call_Type")]
        : [];
    case APPOINTMENTS: {
      const links = [["Appointment_For"]] as const;
      if (kind === "create") return [found("appointment_booked", links)];
      if (became(event, "Status", "Cancelled"))
        return [found("appointment_cancelled", links, "Status")];
      return Number(record.fields.Rescheduled_Count ?? 0) >
        Number(previous?.fields.Rescheduled_Count ?? 0)
        ? [found("appointment_rescheduled", links, "Appointment_Start_Time")]
        : [];
    }
    case "Cases": {
      const links = [
        ["Related_To", "Contacts"],
        ["Account_Name", "Accounts"],
      ] as const;
      const comments = ({ fields }: RecordData) => recordComments(fields.Comments).length;
      return [
        ...(kind === "create" ? [found("case_created", links)] : []),
        ...(became(event, "Status", "Escalated") ? [found("case_escalated", links, "Status")] : []),
        ...(previous && comments(record) > comments(previous)
          ? [found("case_commented", links, "Comments")]
          : []),
      ];
    }
    case "Campaign_Members": {
      if (!became(event, "Member_Status", "Responded")) return [];
      const person = refOf(record.fields.Contact, "Contacts") ?? refOf(record.fields.Lead, "Leads");
      const campaign = refOf(record.fields.Campaign, "Campaigns");
      return person && campaign
        ? [{ source: "campaign_responded", record: person, cause: campaign }]
        : [];
    }
    case "Notes": {
      const parent = refOf(record.fields.Parent_Id);
      return kind === "create" && parent
        ? [
            {
              source: "note_added",
              record: parent,
              cause: { module, id: record.id },
              fields: ["Notes.Parent_Id"],
            },
          ]
        : [];
    }
    default:
      return [];
  }
}

/** Which values a customer changed is not told; the timeline of the record has them. */
function signalOfPortal({ module, kind, record }: RecordWriteEvent): Found {
  const { link, ...place } = about(module, record, [
    ["Related_To", "Contacts"],
    ["Contact_Name", "Contacts"],
  ]);
  return { source: kind === "create" ? "portal_added" : "portal_changed", ...place, fields: link };
}

/**
 * Hears of every write and stores the signals in it. `portal` marks the writes of a customer who
 * is signed in to a portal: those are one signal of the portal, not also one of the module.
 */
export function signalWriteObserver(
  ctx: OrgContext,
  raise: (orgId: string, drafts: readonly SignalDraft[]) => Promise<void>,
  { portal = false }: { portal?: boolean } = {},
): RecordWriteObserver {
  return {
    assertEditable: async () => {},
    async afterWrite(event) {
      const found = portal ? [signalOfPortal(event)] : signalsOfWrite(event);
      if (!found.length) return;
      const id = event.eventId ?? crypto.randomUUID();
      await raise(
        ctx.orgId,
        found.map(({ source, record, cause, fields }) => ({
          source,
          record,
          cause,
          fields: fields ?? [],
          key: `${id}:${source}`,
          actorUserId: portal ? null : ctx.userId || null,
        })),
      );
    },
  };
}
