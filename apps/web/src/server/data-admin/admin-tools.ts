import type { OrgContext } from "@crm/core";
import {
  type AccessSnapshot,
  deleteProfile,
  deleteRole,
  getAccessSnapshot,
  listProfiles,
  listRoles,
} from "@crm/core/access";
import type { AuditArea } from "@crm/core/audit-log";
import {
  ADMIN_TOOLS,
  type AdminTool,
  type AdminToolItem,
  type Criterion,
  criteriaSchema,
  itemUsage,
  matches,
  noteDeletions,
  storedModuleNames,
} from "@crm/core/data-admin";
import { ForbiddenError, isAppError, parseInput } from "@crm/core/errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "@crm/core/format";
import { createWebformService } from "@crm/core/webforms";
import { z } from "zod";
import { permissionAllows, type RoutePermission } from "@/lib/access/route-permission";
import { getAutomationRules } from "@/lib/automation";
import { definitionPorts } from "@/lib/definitions/ports";
import { getRecordService } from "@/lib/records";
import { getTemplateStore } from "@/server/mail/templates";

type Facts = Pick<AdminToolItem, "id" | "name"> &
  Partial<Omit<AdminToolItem, "id" | "name" | "blocked">> & {
    /** The feature's own rules forbid the deletion. */
    used?: boolean;
  };
interface Tool {
  /** Next to data management, the right the feature's own page asks for. */
  permission: RoutePermission;
  area: AuditArea;
  list(ctx: OrgContext): Promise<Facts[]>;
  remove(ctx: OrgContext, item: AdminToolItem): Promise<void>;
}

const webforms = createWebformService();
const reports = async (ctx: OrgContext) => {
  const result = await (await definitionPorts()).reports.list(ctx);
  if (!result.ok) throw new Error(`The reports cannot be read: ${result.error.code}`);
  return result.value;
};

/**
 * Every list and every deletion goes through the service of the feature, which keeps its own
 * rules. Ready-made items are not listed: nobody can delete them.
 */
const TOOLS: Readonly<Record<AdminTool, Tool>> = {
  templates: {
    permission: { admin: "manageTemplates" },
    area: "email_templates",
    list: async (ctx) =>
      (await getTemplateStore(ctx).list()).map(({ id, name, module, status, isAssociated }) => ({
        id,
        name,
        module,
        status,
        used: isAssociated,
      })),
    remove: (ctx, { id }) => getTemplateStore(ctx).delete(id),
  },
  views: {
    permission: { tool: "manageViews" },
    area: "admin_tools",
    async list(ctx) {
      const service = getRecordService(ctx);
      const items: Facts[] = [];
      for (const module of await storedModuleNames(ctx)) {
        // A module the person may not open keeps its views to itself.
        const views = await service.listViews(module).catch((error) => {
          if (isAppError(error)) return [];
          throw error;
        });
        for (const { id, name, editable, details } of views)
          if (editable && details)
            items.push({
              id,
              name,
              module,
              createdBy: details.createdBy,
              createdAt: details.createdTime,
              modifiedBy: details.modifiedBy,
              modifiedAt: details.modifiedTime,
            });
      }
      return items;
    },
    async remove(ctx, { id, module }) {
      await getRecordService(ctx).deleteView?.(module ?? "", id);
    },
  },
  workflows: {
    permission: { admin: "manageAutomation" },
    area: "workflow_rules",
    list: async (ctx) =>
      (await getAutomationRules().listWorkflows(ctx)).map(
        ({ id, name, module, active, trigger }) => ({
          id,
          name,
          module,
          status: active ? "active" : "inactive",
          trigger: trigger.kind === "record" ? trigger.on : trigger.kind,
        }),
      ),
    remove: (ctx, { id }) => getAutomationRules().remove(ctx, "workflow", id),
  },
  reports: {
    permission: { feature: "reports", action: "manage" },
    area: "admin_tools",
    list: async (ctx) =>
      (await reports(ctx))
        .filter(({ createdBy }) => ctx.role === "admin" || createdBy === ctx.userId)
        .map(({ id, name, module, folder }) => ({ id, name, module, folder })),
    async remove(ctx, { id }) {
      const result = await (await definitionPorts()).reports.remove(ctx, id);
      if (!result.ok)
        throw result.error.code === "forbidden"
          ? new ForbiddenError(undefined, "permission_denied")
          : new Error(`The report was not deleted: ${result.error.code}`);
    },
  },
  roles: {
    permission: { admin: "userManagement" },
    area: "roles",
    list: async (ctx) =>
      (await listRoles(ctx))
        .filter(({ parentRoleId }) => parentRoleId !== null)
        .map(({ id, name, memberCount }) => ({
          id,
          name,
          users: memberCount,
          used: memberCount > 0,
        })),
    async remove(ctx, { id }) {
      const role = (await listRoles(ctx)).find((entry) => entry.id === id);
      // Only unused roles come here; what still names one goes to the role above it.
      await deleteRole(ctx, { roleId: id, transferRoleId: role?.parentRoleId ?? "" });
    },
  },
  profiles: {
    permission: { admin: "userManagement" },
    area: "profiles",
    list: async (ctx) =>
      (await listProfiles(ctx))
        .filter(({ kind }) => kind === "custom")
        .map(({ id, name, memberCount }) => ({
          id,
          name,
          users: memberCount,
          used: memberCount > 0,
        })),
    // Without a replacement the service refuses a profile that somebody got in the meantime.
    remove: (ctx, { id }) => deleteProfile(ctx, { profileId: id }),
  },
  webforms: {
    permission: { admin: "manageWebforms" },
    area: "webforms",
    list: async (ctx) =>
      (await webforms.listForms(ctx)).map(({ id, name, module, status }) => ({
        id,
        name,
        module,
        status,
      })),
    remove: (ctx, { id }) => webforms.deleteForm(ctx, id),
  },
};

const DATA_MANAGEMENT: RoutePermission = { admin: "dataManagement" };

/** The features this person can clean up. */
export function openTools(snapshot: AccessSnapshot): AdminTool[] {
  if (!permissionAllows(snapshot, DATA_MANAGEMENT)) return [];
  return ADMIN_TOOLS.filter((tool) => permissionAllows(snapshot, TOOLS[tool].permission));
}

export const toolArea = (tool: AdminTool): AuditArea => TOOLS[tool].area;

async function requireTool(ctx: OrgContext, value: unknown): Promise<AdminTool> {
  const tool = parseInput(z.enum(ADMIN_TOOLS), value);
  if (!openTools(await getAccessSnapshot(ctx)).includes(tool))
    throw new ForbiddenError(undefined, "permission_denied");
  return tool;
}

async function find(
  ctx: OrgContext,
  tool: AdminTool,
  criteria: readonly Criterion[],
): Promise<AdminToolItem[]> {
  const [items, usage] = await Promise.all([TOOLS[tool].list(ctx), itemUsage(ctx, tool)]);
  return items
    .map(({ used, ...facts }): AdminToolItem => {
      const { referenced, waiting, ...known } = usage.get(facts.id) ?? {};
      return {
        module: null,
        createdBy: null,
        createdAt: null,
        modifiedBy: null,
        modifiedAt: null,
        lastUsedAt: null,
        status: null,
        trigger: null,
        users: null,
        folder: null,
        ...known,
        ...facts,
        blocked: used || referenced ? "in_use" : waiting ? "waiting_submissions" : null,
      };
    })
    .filter((item) => matches(item, criteria, ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE));
}

export async function findUnused(
  ctx: OrgContext,
  toolName: unknown,
  criteria: unknown,
): Promise<AdminToolItem[]> {
  const tool = await requireTool(ctx, toolName);
  return find(ctx, tool, parseInput(criteriaSchema(tool), criteria));
}

export const MAX_DELETED = 500;
export interface UnusedDeletion {
  tool: AdminTool;
  deleted: AdminToolItem[];
  /** Not deleted: used since the list was shown, no longer matching, or refused by the feature. */
  kept: { id: string; name: string | null }[];
}

/**
 * Deletes chosen items one by one. Each has to match the same criteria still, so what somebody
 * used or changed since the list was shown stays.
 */
export async function deleteUnused(
  ctx: OrgContext,
  toolName: unknown,
  criteria: unknown,
  ids: unknown,
): Promise<UnusedDeletion> {
  const tool = await requireTool(ctx, toolName);
  const chosen = parseInput(z.array(z.string().min(1).max(100)).min(1).max(MAX_DELETED), ids);
  const current = new Map(
    (await find(ctx, tool, parseInput(criteriaSchema(tool), criteria))).map((item) => [
      item.id,
      item,
    ]),
  );
  const result: UnusedDeletion = { tool, deleted: [], kept: [] };
  try {
    for (const id of new Set(chosen)) {
      const item = current.get(id);
      if (!item || item.blocked) {
        result.kept.push({ id, name: item?.name ?? null });
        continue;
      }
      try {
        await TOOLS[tool].remove(ctx, item);
        result.deleted.push(item);
      } catch (error) {
        if (!isAppError(error)) throw error;
        result.kept.push({ id, name: item.name });
      }
    }
  } finally {
    // Also what was deleted before something broke.
    await noteDeletions(ctx, tool, result.deleted);
  }
  return result;
}
