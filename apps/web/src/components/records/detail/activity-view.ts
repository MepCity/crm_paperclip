"use client";

import type { ActivityKind } from "@crm/core/records";
import { usePreference } from "@/lib/preferences";
import type { ActivityVariant } from "@/lib/records/parent-activities";

export type { ActivityVariant };

/** The columns of the kinds, one list by date, or one table per kind. */
export const ACTIVITY_VIEWS = ["column", "chronological", "tab"] as const;
export type ActivityView = (typeof ACTIVITY_VIEWS)[number];

/** More fields would hide the activity itself. */
export const ACTIVITY_FIELD_LIMIT = 5;

/** How a person looks at the open or closed activities of every record. */
export function useActivityView(variant: ActivityVariant) {
  const [stored, setView] = usePreference<string>(`activity-view:${variant}`, "column");
  const view = ACTIVITY_VIEWS.find((name) => name === stored) ?? "column";
  return [view, (next: ActivityView) => setView(next)] as const;
}

/** The fields a person added to one kind of activity. */
export function useActivityFields(variant: ActivityVariant, kind: ActivityKind) {
  const [stored, store] = usePreference<string>(`activity-fields:${variant}:${kind}`, "");
  const names = stored ? stored.split(",").slice(0, ACTIVITY_FIELD_LIMIT) : [];
  return [names, (next: readonly string[]) => store(next.join(","))] as const;
}
