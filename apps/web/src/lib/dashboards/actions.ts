"use server";

import { listMembers, type OrgContext } from "@crm/core";
import { throughChannel } from "@crm/core/access";
import type {
  Dashboard,
  DashboardComponent,
  DashboardInput,
  DashboardPeriod,
} from "@crm/core/dashboards";
import type { DefinitionResult } from "@crm/core/definitions";
import { ForbiddenError } from "@crm/core/errors";
import type { Criteria } from "@crm/core/records";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { componentTitle } from "@/modules/analytics/labels";
import type { ComponentFilters, DashboardRun, WideFilterOffer } from "@/modules/analytics/port";
import { ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";
import {
  checkFilters,
  checkWideFilter,
  dashboardPort,
  findDashboard,
  runComponents,
  wideFilterOffer,
} from "./dashboards";

const failed = (code: "forbidden" | "not_found" | "validation" | "unavailable") =>
  ({ ok: false, error: { code } }) as const;

/** One failure shape for every action; each action states its permission. */
async function act<T>(
  orgSlug: string,
  permit: (ctx: OrgContext) => Promise<void>,
  work: (ctx: OrgContext) => Promise<DefinitionResult<T>>,
): Promise<DefinitionResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await permit(ctx);
    return await work(ctx);
  } catch (error) {
    return failed(error instanceof ForbiddenError ? "forbidden" : "unavailable");
  }
}

async function runStored(
  ctx: OrgContext,
  id: string,
  period: DashboardPeriod | null | undefined,
  componentId?: string,
  filters?: ComponentFilters,
  wide?: Criteria | null,
): Promise<DefinitionResult<DashboardRun>> {
  const dashboard = await findDashboard(ctx, id);
  if (!dashboard) return failed("not_found");
  const components = componentId
    ? dashboard.components.filter((component) => component.id === componentId)
    : dashboard.components;
  const chosen = await checkFilters(ctx, dashboard.components, filters);
  const overall = await checkWideFilter(ctx, dashboard, wide);
  if (!chosen || overall === null) return failed("validation");
  return {
    ok: true,
    value: await runComponents(
      ctx,
      components,
      period === undefined ? dashboard.period : period,
      chosen,
      overall,
    ),
  };
}

export async function runDashboard(
  orgSlug: string,
  id: string,
  period?: DashboardPeriod | null,
  componentId?: string,
  filters?: ComponentFilters,
  wide?: Criteria | null,
): Promise<DefinitionResult<DashboardRun>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    (ctx) => runStored(ctx, id, period, componentId, filters, wide),
  );
}

/** The numbers for a file; the browser writes it in the person's own language and formats. */
export async function exportDashboard(
  orgSlug: string,
  id: string,
  period?: DashboardPeriod | null,
  filters?: ComponentFilters,
  wide?: Criteria | null,
): Promise<DefinitionResult<DashboardRun>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "export" }),
    (ctx) => throughChannel("export", () => runStored(ctx, id, period, undefined, filters, wide)),
  );
}

export async function previewComponents(
  orgSlug: string,
  components: readonly DashboardComponent[],
  period: DashboardPeriod | null,
): Promise<DefinitionResult<DashboardRun>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "manage" }),
    async (ctx) => {
      const checked = await (await dashboardPort()).validateComponents(ctx, components);
      return checked.ok
        ? { ok: true, value: await runComponents(ctx, checked.value, period) }
        : checked;
    },
  );
}

/** Fields and people for the component form. */
export async function dashboardFields(orgSlug: string, module: string) {
  return act(
    orgSlug,
    (ctx) =>
      requireActionPermission(ctx, {
        allOf: [
          { feature: "analytics", action: "manage" },
          { module: typeof module === "string" ? module : "", action: "view" },
        ],
      }),
    async (ctx) => {
      const [metadata, members] = await Promise.all([
        getRecordService(ctx).getModule(module),
        listMembers(ctx),
      ]);
      return {
        ok: true as const,
        value: {
          fields: metadata.fields,
          users: members.map((member) => ({ id: member.userId, name: member.name })),
        },
      };
    },
  );
}

/** Only the fields the author chose, and of those only what this person may see. */
export async function dashboardFilterFields(orgSlug: string, id: string, componentId: string) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    async (ctx) => {
      const dashboard = await findDashboard(ctx, id);
      const component = dashboard?.components.find((item) => item.id === componentId);
      if (!component?.filter) return failed("not_found");
      const { fields: chosen } = component.filter;
      const [metadata, members] = await Promise.all([
        getRecordService(ctx).getModule(component.module),
        listMembers(ctx),
      ]);
      return {
        ok: true as const,
        value: {
          fields: metadata.fields.filter((field) => chosen.includes(field.apiName)),
          users: members.map((member) => ({ id: member.userId, name: member.name })),
        },
      };
    },
  );
}

export async function wideFilterFields(
  orgSlug: string,
  id: string,
): Promise<DefinitionResult<WideFilterOffer>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    async (ctx) => {
      const dashboard = await findDashboard(ctx, id);
      const offer = dashboard && (await wideFilterOffer(ctx, dashboard));
      if (!offer) return failed("not_found");
      const members = await listMembers(ctx);
      return {
        ok: true,
        value: { ...offer, users: members.map(({ userId, name }) => ({ id: userId, name })) },
      };
    },
  );
}

export async function saveWideFilter(
  orgSlug: string,
  id: string,
  criteria: Criteria | null,
): Promise<DefinitionResult<null>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    async (ctx) => (await dashboardPort()).setFilter(ctx, id, criteria),
  );
}

export async function saveDashboard(
  orgSlug: string,
  input: DashboardInput,
  options: { idempotencyKey: string } | { id: string; expectedRevision: number },
): Promise<DefinitionResult<Dashboard>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "manage" }),
    async (ctx) => {
      const port = await dashboardPort();
      return "id" in options
        ? port.update(
            ctx,
            { ...input, id: options.id },
            { expectedRevision: options.expectedRevision },
          )
        : port.create(ctx, input, options);
    },
  );
}

export async function deleteDashboard(
  orgSlug: string,
  id: string,
): Promise<DefinitionResult<null>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "manage" }),
    async (ctx) => (await dashboardPort()).remove(ctx, id),
  );
}

/** The copy belongs to the person who makes it and is private until they share it. */
export async function cloneDashboard(
  orgSlug: string,
  id: string,
  name: string,
): Promise<DefinitionResult<Dashboard>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "manage" }),
    async (ctx) => {
      const [port, source, t] = await Promise.all([
        dashboardPort(),
        findDashboard(ctx, id),
        getUiTranslations(),
      ]);
      if (!source) return failed("not_found");
      if (typeof name !== "string") return failed("validation");
      const readyMade = id === ORG_OVERVIEW_ID;
      const components = source.components.map((component) => ({
        ...component,
        title: componentTitle(component.title, readyMade, t),
        rows: component.rows.map((row) => ({
          ...row,
          title: componentTitle(row.title, readyMade, t),
        })),
      }));
      const { description, folder, period, filter } = source;
      // "Name (copy)", then "Name (copy) 2", … until one is free.
      for (let count = 1; ; count++) {
        const result = await port.create(
          ctx,
          {
            name: `${name.slice(0, 250)}${count === 1 ? "" : ` ${count}`}`,
            description,
            folder,
            period,
            components,
            ...(filter ? { filter } : {}),
            access: "private",
            sharedUsers: [],
            sharedRoles: [],
          },
          { idempotencyKey: crypto.randomUUID() },
        );
        if (result.ok || result.error.code !== "conflict" || count >= 20) return result;
      }
    },
  );
}

export async function favoriteDashboard(
  orgSlug: string,
  id: string,
  favorite: boolean,
): Promise<DefinitionResult<null>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    async (ctx) => (await dashboardPort()).setFavorite(ctx, id, favorite),
  );
}

export async function setDefaultDashboard(
  orgSlug: string,
  id: string,
  isDefault: boolean,
): Promise<DefinitionResult<null>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    async (ctx) => (await dashboardPort()).setDefault(ctx, id, isDefault),
  );
}
