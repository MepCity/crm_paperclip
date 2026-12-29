"use client";

import type { SeriesInfo } from "@crm/core/activity-automation";
import type { ModuleMetadata, RecordInput } from "@crm/core/records";
import { apiFetch } from "@/lib/api/client/fetch";
import { encodeInput } from "@/lib/api/wire/codec";

export type { SeriesInfo };

export const hasSeries = (module: string) => module === "Tasks" || module === "Events";

const path = (module: string, recordId: string) =>
  `/crm/v2.1/${module}/${encodeURIComponent(recordId)}/series`;

/** The series, when the activity repeats and later occurrences can still be changed. */
export async function fetchSeries(
  orgSlug: string,
  module: string,
  recordId: string,
): Promise<SeriesInfo | null> {
  if (!hasSeries(module)) return null;
  const { series } = (await apiFetch(orgSlug, path(module, recordId))) as {
    series: SeriesInfo | null;
  };
  return series;
}

export async function applyToSeries(
  orgSlug: string,
  module: string,
  recordId: string,
  fields: readonly string[],
): Promise<void> {
  await apiFetch(orgSlug, path(module, recordId), { method: "POST", body: { fields } });
}

/** Saves this occurrence and copies the named fields to the later ones: all of them or none. */
export async function saveWithLater(
  orgSlug: string,
  metadata: ModuleMetadata,
  recordId: string,
  { input, seen, fields }: { input: RecordInput; seen: RecordInput; fields: readonly string[] },
): Promise<void> {
  await apiFetch(orgSlug, path(metadata.apiName, recordId), {
    method: "POST",
    body: {
      fields,
      data: [encodeInput(input, metadata)],
      seen: encodeInput(seen, metadata),
    },
  });
}

export async function deleteSeriesFromHere(
  orgSlug: string,
  module: string,
  recordId: string,
): Promise<void> {
  await apiFetch(orgSlug, path(module, recordId), { method: "DELETE" });
}
