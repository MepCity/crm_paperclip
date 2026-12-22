import type { JobDefinition } from "../jobs/types";

export const ACTIVITY_REMINDER_JOB_KIND = "activity_reminder";
export const ACTIVITY_SERIES_JOB_KIND = "activity_series";

export const activityJobDefinitions: readonly JobDefinition[] = [
  {
    kind: ACTIVITY_REMINDER_JOB_KIND,
    version: 1,
    // `dueRef` is the delivery time in epoch seconds: a changed reminder makes the old job void.
    referenceKeys: ["moduleRef", "recordId", "slotRef", "dueRef"],
    retrySafe: true,
  },
  {
    kind: ACTIVITY_SERIES_JOB_KIND,
    version: 1,
    referenceKeys: ["seriesId"],
    retrySafe: true,
  },
];

export type SeriesInfo = {
  seriesId: string;
  rule: string;
  /** Later occurrences that already exist as records. */
  upcoming: number;
};
