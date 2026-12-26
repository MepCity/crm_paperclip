import { createHmac } from "node:crypto";
import type { FieldDefinition, RecordData } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { type CriteriaRuntime, matches } from "../records/fixture/query";
import { isJsonObject } from "../records/json";
import { derivePurposeKey } from "../webforms/tokens";
import type { Touchpoint, TrackingStage } from "./model";

export function identityKey(orgId: string, scope: string, value: string): string {
  return createHmac("sha256", derivePurposeKey("path-finder"))
    .update(JSON.stringify([orgId, scope, value]))
    .digest("hex");
}

export function identifierHash(
  orgId: string,
  module: string,
  field: string,
  value: unknown,
  phone = false,
): string | undefined {
  const lookup = isJsonObject(value);
  const scalar = lookup ? value.id : value;
  if (typeof scalar !== "string" && typeof scalar !== "number" && typeof scalar !== "boolean")
    return undefined;
  const normalized = phone
    ? String(scalar).replace(/[^0-9]/g, "")
    : String(scalar).trim().toLowerCase();
  if (!normalized) return undefined;
  const scope =
    field === "id"
      ? `record:${module}`
      : lookup
        ? `lookup:${String(value.module ?? "")}`
        : phone
          ? "phone"
          : "value";
  return identityKey(orgId, scope, normalized);
}

export interface StageFact {
  id: string;
  name: string;
  end: boolean;
  keys: string[];
  carriesConversion: boolean;
}

interface PointFact {
  matched: boolean;
  keys: string[];
  carriesConversion: boolean;
}

export interface StageObservation {
  id: string;
  name: string;
  end: boolean;
  points: PointFact[];
}

export interface VersionFacts {
  finderId: string;
  version: number;
  stages: StageObservation[];
}

export function observeStages(
  orgId: string,
  stages: readonly TrackingStage[],
  event: { type: Touchpoint; module: string; record: RecordData; layout: string | null },
  definitions: ReadonlyMap<string, FieldDefinition>,
  runtime: CriteriaRuntime,
): StageObservation[] {
  const { type, module, record, layout } = event;
  const fields: RecordData["fields"] = { ...record.fields, id: record.id };
  const hashes = new Map<string, string | undefined>();
  const hashOf = (field: string) => {
    if (!hashes.has(field))
      hashes.set(
        field,
        identifierHash(
          orgId,
          module,
          field,
          fields[field],
          definitions.get(field)?.dataType === "phone",
        ),
      );
    const hash = hashes.get(field);
    return hash ? [hash] : [];
  };
  return stages.flatMap(({ id, name, end, touchpoints }) => {
    const points = touchpoints.flatMap((point) => {
      if (
        point.type !== type ||
        point.module !== module ||
        (point.layout !== null && point.layout !== layout)
      )
        return [];
      // The worker receives condition results and hashes, never the record's field values.
      const matched =
        !point.criteria ||
        (criteriaRows(point.criteria).every(({ field }) => definitions.has(field)) &&
          matches({ ...record, fields }, point.criteria, runtime, definitions));
      return [
        {
          matched,
          keys: matched ? point.identifiers.flatMap(hashOf) : [],
          carriesConversion: point.identifiers.some((field) => field !== "id"),
        },
      ];
    });
    return points.length ? [{ id, name, end, points }] : [];
  });
}

export function matchingStages(stages: readonly StageObservation[]): StageFact[] {
  return stages
    .flatMap(({ id, name, end, points }) => {
      const matched = points.filter(({ matched }) => matched);
      return matched.length
        ? [
            {
              id,
              name,
              end,
              keys: [...new Set(matched.flatMap(({ keys }) => keys))],
              carriesConversion: matched.some(({ carriesConversion }) => carriesConversion),
            },
          ]
        : [];
    })
    .sort((a, b) => Number(a.end) - Number(b.end) || a.id.localeCompare(b.id));
}

/** A touchpoint can advance several states at once, until the first end state. */
export function visitsForEvent(stages: readonly StageObservation[]): StageFact[] {
  const matching = matchingStages(stages);
  const end = matching.findIndex((stage) => stage.end);
  return end === -1 ? matching : matching.slice(0, end + 1);
}
