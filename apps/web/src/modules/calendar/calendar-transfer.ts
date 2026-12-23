import type { Criteria, RecordData, RecordService } from "@crm/core/records";
import { MEETINGS_FORM_VENUE_DEFAULT } from "@/modules/meetings/meetings-form-rules";
import { eventKey, type IcsEvent, meetingsToIcs } from "./ics";

export interface ImportResult {
  created: number;
  skipped: number;
  failed: number;
  /** Repeating events added for their first date only: meetings cannot repeat in their way. */
  firstOnly: number;
}

const OWN: Criteria = { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } };
const FIELDS = ["Event_Title", "Start_DateTime", "End_DateTime", "All_day", "Venue", "Description"];
const PAGE_SIZE = 100;
/** Title of an imported event that had none. */
export const UNTITLED = "(no title)";

/** Every meeting the signed-in user owns. */
export async function ownMeetings(service: RecordService): Promise<RecordData[]> {
  const records: RecordData[] = [];
  for (let page = 1; ; page++) {
    const result = await service.list("Events", {
      viewId: "all-meetings",
      page,
      perPage: PAGE_SIZE,
      fields: FIELDS,
      filters: OWN,
    });
    records.push(...result.records);
    if (!result.moreRecords) return records;
  }
}

export async function exportOwnMeetings(service: RecordService, host: string, now = new Date()) {
  return meetingsToIcs(await ownMeetings(service), now, host);
}

const keyOf = (record: RecordData) =>
  eventKey({
    title: String(record.fields.Event_Title ?? ""),
    start: String(record.fields.Start_DateTime ?? ""),
    end: String(record.fields.End_DateTime ?? ""),
    allDay: record.fields.All_day === true,
  });

/**
 * Creates a meeting of the user for every event of the file they do not already have. An event
 * with the same title, start and end as one of their meetings is skipped, so importing the same
 * file twice adds nothing the second time. A repeating event becomes a repeating meeting.
 */
export async function importEvents(
  service: RecordService,
  events: readonly IcsEvent[],
  ownerId: string,
): Promise<ImportResult> {
  const known = new Set((await ownMeetings(service)).map(keyOf));
  let created = 0;
  let skipped = 0;
  let failed = 0;
  let firstOnly = 0;
  for (const event of events) {
    const title = event.title || UNTITLED;
    const key = eventKey({ ...event, title });
    if (known.has(key)) {
      skipped++;
      continue;
    }
    try {
      await service.create("Events", {
        Owner: ownerId,
        Event_Title: title,
        All_day: event.allDay,
        Start_DateTime: event.start,
        End_DateTime: event.end,
        Meeting_Venue__s: MEETINGS_FORM_VENUE_DEFAULT,
        ...(event.rule ? { Recurring_Activity: { RRULE: event.rule } } : {}),
        ...(event.location ? { Venue: event.location.slice(0, 255) } : {}),
        ...(event.description ? { Description: event.description.slice(0, 32000) } : {}),
      });
      known.add(key);
      created++;
      if (event.repeats && !event.rule) firstOnly++;
    } catch {
      failed++;
    }
  }
  return { created, skipped, failed, firstOnly };
}
