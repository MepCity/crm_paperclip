"use server";

import { type OrgContext, storedNames } from "@crm/core";
import { throughChannel } from "@crm/core/access";
import type {
  DefinitionResult,
  OrganizationAddress,
  ReportChart,
  ReportDefinition,
  ReportInput,
} from "@crm/core/definitions";
import { ForbiddenError } from "@crm/core/errors";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { requireActionPermission } from "@/lib/access/action-guard";
import { requireOrgContext } from "@/lib/session";
import type { ReportListItem, ReportResult } from "@/modules/reports/port";
import { definitionMetadata, definitionPorts } from "./ports";

const forbidden = { ok: false, error: { code: "forbidden" } } as const;

/** Profile gate (ADR 0017 §7.1): `false` when the profile refuses the declaration. */
async function passes(check: Promise<void>): Promise<boolean> {
  try {
    await check;
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

const definitionError = (error: unknown) =>
  error instanceof ForbiddenError
    ? "forbidden"
    : error && typeof error === "object" && "definitionCode" in error
      ? error.definitionCode === "validation"
        ? "validation"
        : "unavailable"
      : "unavailable";

/** The ready-made report of this id as delivered; null for a saved one. */
async function readyMade(id: string) {
  const { deliveredReport, isCloneable, READY_MADE_REPORTS } = await import(
    "@/modules/reports/ready-made"
  );
  const report = READY_MADE_REPORTS.find((item) => item.id === id);
  return report && { id, builtIn: deliveredReport(report), cloneable: isCloneable(report) };
}

export async function saveReport(
  orgSlug: string,
  input: ReportInput,
  options: { idempotencyKey: string } | { id: string; expectedRevision: number },
): Promise<DefinitionResult<ReportDefinition>> {
  const ctx = await requireOrgContext(orgSlug);
  if (!(await passes(requireActionPermission(ctx, { feature: "reports", action: "manage" }))))
    return forbidden;
  try {
    const { reports } = await definitionPorts();
    const { editableReportInput, mayStoreReport, openJoinedFilters, preserveHiddenCategories } =
      await import("./reports");
    const { validateReportDefinition } = await import("@crm/core/definitions");
    // The rules below read the input, so its shape comes first.
    const valid = await validateReportDefinition(
      definitionMetadata(),
      ctx,
      openJoinedFilters(ctx, input),
    );
    const accessInput = valid.joined
      ? {
          ...valid,
          joined: valid.joined.map((part, index) =>
            input.joined?.[index]?.sealedCriteria ? { ...part, criteria: null } : part,
          ),
        }
      : valid;
    if (!(await mayStoreReport(ctx, accessInput, "id" in options ? options.id : undefined)))
      return forbidden;
    if (!("id" in options)) {
      const created = await reports.create(ctx, valid, options);
      return created.ok
        ? { ok: true, value: await editableReportInput(ctx, created.value) }
        : created;
    }
    const { id, expectedRevision } = options;
    const ready = await readyMade(id);
    // Only what stored conditions can express: the rest of such a report would be lost.
    if (ready && (!ready.cloneable || valid.module !== ready.builtIn.module || valid.joined))
      return { ok: false, error: { code: "validation" } };
    const next = await preserveHiddenCategories(ctx, valid, id);
    const saved = ready
      ? await reports.changeReady(ctx, ready, { input: next, expectedRevision })
      : await reports.update(ctx, { ...next, id }, { expectedRevision });
    return saved.ok ? { ok: true, value: await editableReportInput(ctx, saved.value) } : saved;
  } catch (error) {
    return { ok: false, error: { code: definitionError(error) } };
  }
}

export async function addOrganizationAddress(
  orgSlug: string,
  input: { displayName: string; address: string; profileIds?: readonly string[] | null },
  idempotencyKey: string,
): Promise<DefinitionResult<OrganizationAddress>> {
  const ctx = await requireOrgContext(orgSlug);
  if (!(await passes(requireActionPermission(ctx, { admin: "emailSettings" })))) return forbidden;
  try {
    return (await definitionPorts()).organizationAddresses.add(ctx, input, {
      idempotencyKey,
    });
  } catch {
    return { ok: false, error: { code: "unavailable" } };
  }
}

/** What a new report starts with: the columns of the module's usual list. */
function firstColumns(
  fields: readonly { apiName: string }[],
  views: readonly { isDefault?: boolean; columns: readonly string[] }[],
): string[] {
  const known = new Set(fields.map(({ apiName }) => apiName));
  const usual = views.find(({ isDefault }) => isDefault) ?? views[0];
  return (usual?.columns ?? []).filter((name) => known.has(name));
}

/** Fields and people for the report builder. */
export async function reportFields(orgSlug: string, module: string) {
  const ctx = await requireOrgContext(orgSlug);
  if (
    !(await passes(
      requireActionPermission(ctx, {
        allOf: [
          { feature: "reports", action: "manage" },
          { module: typeof module === "string" ? module : "", action: "view" },
        ],
      }),
    ))
  )
    return forbidden;
  try {
    const { getRecordService } = await import("@/lib/records");
    const { listMembers } = await import("@crm/core");
    const { reportRelations } = await import("./reports");
    const { nameFields } = await import("@/server/record-name");
    const service = getRecordService(ctx);
    const [metadata, views, members, relations] = await Promise.all([
      service.getModule(module),
      service.listViews(module).catch(() => []),
      listMembers(ctx),
      reportRelations(ctx, module),
    ]);
    return {
      ok: true as const,
      value: {
        fields: metadata.fields,
        recordNameField:
          nameFields(module).find((name) =>
            metadata.fields.some(({ apiName }) => apiName === name),
          ) ?? "id",
        columns: firstColumns(metadata.fields, views),
        pluralLabel: metadata.pluralLabel,
        views: views.map(({ id, name, systemDefined, isDefault }) => ({
          id,
          name,
          systemDefined,
          isDefault,
        })),
        relations,
        users: members.map((member) => ({ id: member.userId, name: member.name })),
      },
    };
  } catch {
    return { ok: false as const, error: { code: "unavailable" as const } };
  }
}

export async function runReport(
  orgSlug: string,
  input: ReportInput,
  /** The first rows only, for the preview beside the builder. */
  preview = false,
): Promise<DefinitionResult<ReportResult>> {
  const ctx = await requireOrgContext(orgSlug);
  // The caller picks the module, so the profile must also view it (ADR 0017 §4.1, MEP-1516).
  const module = typeof input?.module === "string" ? input.module : "";
  if (
    !(await passes(
      requireActionPermission(ctx, {
        allOf: [
          { feature: "reports", action: "view" },
          { module, action: "view" },
        ],
      }),
    ))
  )
    return forbidden;
  try {
    const { validateReportDefinition } = await import("@crm/core/definitions");
    const { mayUseReportCategories, openJoinedFilters, runReportInput } = await import("./reports");
    const validated = await validateReportDefinition(
      definitionMetadata(),
      ctx,
      openJoinedFilters(ctx, input),
    );
    if (!(await mayUseReportCategories(ctx, validated))) return forbidden;
    return {
      ok: true as const,
      value: await runReportInput(ctx, validated, undefined, preview === true),
    };
  } catch (error) {
    return { ok: false, error: { code: definitionError(error) } };
  }
}

/** One failure shape for every action on a stored report; each action states its permission. */
async function reportAction<T>(
  orgSlug: string,
  permit: (ctx: OrgContext) => Promise<void>,
  work: (
    ctx: OrgContext,
    reports: Awaited<ReturnType<typeof definitionPorts>>["reports"],
  ) => Promise<DefinitionResult<T>>,
): Promise<DefinitionResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  if (!(await passes(permit(ctx)))) return forbidden;
  try {
    return await work(ctx, (await definitionPorts()).reports);
  } catch (error) {
    if (error instanceof ForbiddenError) return forbidden;
    return { ok: false, error: { code: "unavailable" } };
  }
}

export async function listReports(
  orgSlug: string,
): Promise<DefinitionResult<readonly ReportListItem[]>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    async (ctx) => {
      const { listReportItems } = await import("./reports");
      return { ok: true, value: await listReportItems(ctx) };
    },
  );
}

const JOINED_SOURCE = {
  allOf: [
    { feature: "reports", action: "view" },
    { feature: "reports", action: "manage" },
  ],
} as const;

/** Only normal saved reports that the creator can open are offered as sources. */
export async function listJoinedReportSources(orgSlug: string, module: string) {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, JOINED_SOURCE),
    async (ctx) => {
      const { joinedSources } = await import("./reports");
      const sources = await joinedSources(ctx, module);
      return { ok: true, value: sources.map(({ id, name }) => ({ id, name })) };
    },
  );
}

export async function readJoinedReportSource(orgSlug: string, module: string, id: string) {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, JOINED_SOURCE),
    async (ctx, reports) => {
      const { editableJoinedPart, reportAccess } = await import("./reports");
      const { reportModules } = await import("@crm/core/definitions/report-relations");
      const { snapshotReport } = await import("@/modules/reports/joined-definition");
      const found = await reports.get(ctx, id);
      if (!found.ok) return found;
      const input = found.value;
      const access = await reportAccess(ctx);
      if (
        input.joined ||
        input.module !== module ||
        !reportModules(input).every(access.canViewModule)
      )
        return forbidden;
      return { ok: true, value: await editableJoinedPart(ctx, snapshotReport(input, id)) };
    },
  );
}

async function stored(
  ctx: OrgContext,
  id: string,
  filter: Criteria | null = null,
  limit?: number,
  uncovered = false,
): Promise<DefinitionResult<ReportResult>> {
  const { isFilterFor, runStoredReport } = await import("./reports");
  if (filter && !(await isFilterFor(ctx, id, filter)))
    return { ok: false, error: { code: "validation" } };
  // A file has rows only, so an export asks for no chart.
  const value = await runStoredReport(ctx, id, {
    filter,
    uncovered,
    ...(limit ? { limit, chart: null } : {}),
  });
  return value ? { ok: true, value } : { ok: false, error: { code: "not_found" } };
}

export async function refreshReport(
  orgSlug: string,
  id: string,
  filter?: Criteria | null,
  uncovered = false,
): Promise<DefinitionResult<ReportResult>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    (ctx) => stored(ctx, id, filter, undefined, uncovered === true),
  );
}

/** Fields and people for the filter and the chart of an open report. */
export async function storedReportFields(
  orgSlug: string,
  id: string,
): Promise<DefinitionResult<{ fields: FieldDefinition[]; users: { id: string; name: string }[] }>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    async (ctx) => {
      const { listMembers } = await import("@crm/core");
      const { readReportFields } = await import("./reports");
      const [fields, members] = await Promise.all([readReportFields(ctx, id), listMembers(ctx)]);
      if (!fields) return { ok: false, error: { code: "not_found" } };
      const users = members.map((member) => ({ id: member.userId, name: member.name }));
      return { ok: true, value: { fields, users } };
    },
  );
}

/** The report with another chart and without rows, for the preview in the form. */
export async function previewReportChart(
  orgSlug: string,
  id: string,
  chart: ReportChart,
  filter: Criteria | null = null,
): Promise<DefinitionResult<ReportResult>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    async (ctx) => {
      const { checkedChart, isFilterFor, runStoredReport } = await import("./reports");
      const valid = await checkedChart(ctx, id, chart);
      if (!valid || (filter && !(await isFilterFor(ctx, id, filter))))
        return { ok: false, error: { code: "validation" } };
      const value = await runStoredReport(ctx, id, { filter, chart: valid, limit: 0 });
      return value ? { ok: true, value } : { ok: false, error: { code: "not_found" } };
    },
  );
}

export async function saveReportChart(
  orgSlug: string,
  id: string,
  chart: ReportChart | null,
): Promise<DefinitionResult<null>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "manage" }),
    async (ctx) => (await import("./reports")).storeChart(ctx, id, chart),
  );
}

/** The rows for a file; the browser writes it in the person's own language and formats. */
export async function exportReport(
  orgSlug: string,
  id: string,
  filter?: Criteria | null,
): Promise<DefinitionResult<ReportResult>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "export" }),
    async (ctx) => {
      const { EXPORT_ROWS } = await import("@/modules/reports/record-port");
      return throughChannel("export", () => stored(storedNames(ctx), id, filter, EXPORT_ROWS));
    },
  );
}

export async function favoriteReport(
  orgSlug: string,
  id: string,
  favorite: boolean,
): Promise<DefinitionResult<null>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    (ctx, reports) => reports.setFavorite(ctx, id, favorite),
  );
}

export async function markReportViewed(
  orgSlug: string,
  id: string,
): Promise<DefinitionResult<null>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "view" }),
    (ctx, reports) => reports.markViewed(ctx, id),
  );
}

export async function deleteReport(orgSlug: string, id: string): Promise<DefinitionResult<null>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "manage" }),
    async (ctx, reports) => {
      const ready = await readyMade(id);
      if (!ready) return reports.remove(ctx, id);
      const removed = await reports.changeReady(ctx, ready, { deleted: true });
      return removed.ok ? { ok: true, value: null } : removed;
    },
  );
}

export async function restoreReport(
  orgSlug: string,
  id: string,
): Promise<DefinitionResult<ReportDefinition>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "manage" }),
    async (ctx, reports) => {
      const ready = await readyMade(id);
      const restored = ready
        ? await reports.changeReady(ctx, ready, { deleted: false })
        : await reports.restore(ctx, id);
      if (!restored.ok) return restored;
      const { editableReportInput } = await import("./reports");
      return { ok: true, value: await editableReportInput(ctx, restored.value) };
    },
  );
}

/** Puts a report into a folder; its conditions and columns stay as they are. */
export async function moveReport(
  orgSlug: string,
  id: string,
  folder: string,
): Promise<DefinitionResult<null>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "manage" }),
    async (ctx, reports) => {
      const ready = await readyMade(id);
      if (!ready) return reports.move(ctx, id, folder);
      const moved = await reports.changeReady(ctx, ready, { folder });
      return moved.ok ? { ok: true, value: null } : moved;
    },
  );
}

export async function cloneReport(
  orgSlug: string,
  id: string,
  name: string,
): Promise<DefinitionResult<ReportDefinition>> {
  return reportAction(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "reports", action: "manage" }),
    async (ctx, reports) => {
      const { editableReportInput, mayStoreReport, storeChart, storedInput } = await import(
        "./reports"
      );
      if ((await readyMade(id))?.cloneable === false)
        return { ok: false, error: { code: "validation" } };
      const source = await storedInput(ctx, id);
      if (!source) return { ok: false, error: { code: "not_found" } };
      const copy = source.input;
      if (!(await mayStoreReport(ctx, { ...copy, name }, id))) return forbidden;
      // "Name (copy)", then "Name (copy) 2", … until one is free.
      for (let count = 1; ; count++) {
        const suffix = count === 1 ? "" : ` ${count}`;
        const result = await reports.create(
          ctx,
          { ...copy, name: `${name.slice(0, 250)}${suffix}` },
          { idempotencyKey: crypto.randomUUID() },
        );
        if (result.ok) {
          const chart = await reports.chart(ctx, id);
          // The copy is there either way; a chart that cannot come along is left out.
          if (chart.ok && chart.value) await storeChart(ctx, result.value.id, chart.value);
        }
        if (result.ok) return { ok: true, value: await editableReportInput(ctx, result.value) };
        if (result.error.code !== "conflict" || count >= 20) return result;
      }
    },
  );
}
