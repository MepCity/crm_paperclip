"use server";

import { listMembers, type OrgContext } from "@crm/core";
import type {
  Dashboard,
  DashboardComponent,
  DashboardInput,
  DashboardPeriod,
} from "@crm/core/dashboards";
import type { DefinitionResult } from "@crm/core/definitions";
import { ForbiddenError } from "@crm/core/errors";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { componentTitle } from "@/modules/analytics/labels";
import type { DashboardRun } from "@/modules/analytics/port";
import { ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";
import { dashboardPort, findDashboard, runComponents } from "./dashboards";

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
): Promise<DefinitionResult<DashboardRun>> {
  const dashboard = await findDashboard(ctx, id);
  if (!dashboard) return failed("not_found");
  const components = componentId
    ? dashboard.components.filter((component) => component.id === componentId)
    : dashboard.components;
  return {
    ok: true,
    value: await runComponents(ctx, components, period === undefined ? dashboard.period : period),
  };
}

export async function runDashboard(
  orgSlug: string,
  id: string,
  period?: DashboardPeriod | null,
  componentId?: string,
): Promise<DefinitionResult<DashboardRun>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "view" }),
    (ctx) => runStored(ctx, id, period, componentId),
  );
}

/** The numbers for a file; the browser writes it in the person's own language and formats. */
export async function exportDashboard(
  orgSlug: string,
  id: string,
  period?: DashboardPeriod | null,
): Promise<DefinitionResult<DashboardRun>> {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, { feature: "analytics", action: "export" }),
    (ctx) => runStored(ctx, id, period),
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
      const { description, folder, period } = source;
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
