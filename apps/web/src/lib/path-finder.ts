import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import { isAppError } from "@crm/core/errors";
import {
  createPathFinderTracker,
  type TouchpointModule,
  type TrailVisit,
} from "@crm/core/path-finder";
import type { OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { getCustomizationCoordinator } from "./customization";
import { getMadeModules } from "./made-modules";
import { getPageRecords, getRecordService } from "./records";

export const pathFinderTracking = createPathFinderTracker((ctx) =>
  createFixtureRecordService(ctx, {
    system: true,
    sharedMetadata: true,
    schema: getCustomizationCoordinator(),
  }),
);

export async function pathFinderModules(
  ctx: OrgContext,
  requested?: readonly string[],
): Promise<Record<string, TouchpointModule>> {
  const made = requested ? [] : await getMadeModules(ctx).list();
  const modules = [
    ...new Set(requested ?? [...AUTOMATION_MODULES, ...made.map(({ apiName }) => apiName)]),
  ];
  const records = getRecordService(ctx);
  const schema = getCustomizationCoordinator();
  const metadata = await Promise.all(
    modules.map(async (module) => {
      try {
        const { fields, pluralLabel, layoutId } = await records.getModuleProjection(module);
        const layouts = schema
          .read(ctx.orgId, module)
          .layouts.map(({ id, label }) => ({ id, name: label }));
        return [
          [
            module,
            {
              label: pluralLabel,
              fields,
              layouts: layouts.length ? layouts : [{ id: layoutId, name: layoutId }],
            },
          ] as const,
        ];
      } catch (error) {
        if (
          isAppError(error) &&
          ["not_found", "forbidden", "permission_denied"].includes(error.code)
        )
          return [];
        throw error;
      }
    }),
  );
  return Object.fromEntries(metadata.flat());
}

export async function visibleTrailRecords(ctx: OrgContext, visits: readonly TrailVisit[]) {
  const records = getPageRecords(ctx);
  const modules = new Map<string, ReturnType<typeof records.getModuleProjection>>();
  const distinct = new Map(
    visits.map((visit) => [JSON.stringify([visit.module, visit.recordId]), visit]),
  );
  const names = await Promise.all(
    [...distinct].map(async ([key, { module, recordId }]) => {
      if (!module || !recordId) return [key, null] as const;
      try {
        const record = await records.get(module, recordId);
        const metadata = modules.get(module) ?? records.getModuleProjection(module);
        modules.set(module, metadata);
        const { displayNameField } = await metadata;
        const value = displayNameField ? record.fields[displayNameField] : undefined;
        return [
          key,
          {
            name: typeof value === "string" && value ? value : null,
            href: `/crm/${ctx.orgSlug}/tab/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}`,
          },
        ] as const;
      } catch (error) {
        if (
          isAppError(error) &&
          ["not_found", "forbidden", "permission_denied"].includes(error.code)
        )
          return [key, null] as const;
        throw error;
      }
    }),
  );
  const visible = new Map(names);
  return ({ id, stage, occurredAt, module, recordId }: TrailVisit) => ({
    id,
    stage,
    occurredAt,
    record: visible.get(JSON.stringify([module, recordId])) ?? null,
  });
}
