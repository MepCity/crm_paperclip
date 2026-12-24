import { randomUUID } from "node:crypto";
import type { Criteria } from "../records/contract";
import {
  type Dashboard,
  type DashboardRepository,
  type DashboardUserState,
  type DeletedDashboardComponent,
  isReadyKey,
} from "./types";

/** Unit-test twin only. Never compose this repository into a product store. */
export function createMemoryDashboardRepository(): DashboardRepository {
  interface Entry {
    org: string;
    key: string;
    deleted: { by: string; at: string } | null;
    row: Dashboard;
  }
  const rows = new Map<string, Entry>();
  const parts = new Map<string, DeletedDashboardComponent & { org: string }>();
  const states = new Map<string, Map<string, DashboardUserState>>();
  const reject = (definitionCode: "conflict" | "not_found"): never => {
    throw { definitionCode };
  };
  const present = (org: string) =>
    [...rows.values()].filter((entry) => entry.org === org && !entry.deleted);
  const nameTaken = (org: string, owner: string, name: string, except?: string) =>
    present(org).some(
      ({ key, row }) =>
        !isReadyKey(key) &&
        row.createdBy === owner &&
        row.id !== except &&
        row.name.toLowerCase() === name.toLowerCase(),
    );
  const statesOf = (ctx: { orgId: string; userId: string }) => {
    const key = JSON.stringify([ctx.orgId, ctx.userId]);
    const own = states.get(key) ?? new Map<string, DashboardUserState>();
    states.set(key, own);
    return own;
  };
  return {
    list: async (ctx) => structuredClone(present(ctx.orgId).map(({ row }) => row)),
    get: async (ctx, id) =>
      structuredClone(present(ctx.orgId).find(({ row }) => row.id === id)?.row ?? null),
    getByIdempotencyKey: async (ctx, key) =>
      structuredClone(
        [...rows.values()].find((entry) => entry.org === ctx.orgId && entry.key === key)?.row ??
          null,
      ),
    async create(ctx, input, key) {
      if (!isReadyKey(key) && nameTaken(ctx.orgId, ctx.userId, input.name))
        return reject("conflict");
      const now = new Date().toISOString();
      const row: Dashboard = {
        ...structuredClone(input),
        id: randomUUID(),
        revision: 1,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(row.id, { org: ctx.orgId, key, deleted: null, row });
      return structuredClone(row);
    },
    async update(ctx, input, revision, trash) {
      const entry = present(ctx.orgId).find(({ row }) => row.id === input.id);
      if (!entry) return reject("not_found");
      if (
        entry.row.revision !== revision ||
        (!isReadyKey(entry.key) && nameTaken(ctx.orgId, entry.row.createdBy, input.name, input.id))
      )
        return reject("conflict");
      const { filter: _, ...before } = entry.row;
      entry.row = {
        ...before,
        ...structuredClone(input),
        revision: revision + 1,
        updatedBy: ctx.userId,
        updatedAt: new Date().toISOString(),
      };
      if (trash && "restored" in trash) parts.delete(trash.restored);
      else
        for (const component of trash?.deleted ?? []) {
          const id = randomUUID();
          const deletedAt = new Date().toISOString();
          parts.set(id, {
            org: ctx.orgId,
            ...{ id, dashboardId: input.id, component, deletedBy: ctx.userId, deletedAt },
          });
        }
      return structuredClone(entry.row);
    },
    async remove(ctx, id) {
      const entry = present(ctx.orgId).find(({ row }) => row.id === id);
      if (!entry) return reject("not_found");
      entry.deleted = { by: ctx.userId, at: new Date().toISOString() };
    },
    // Nothing here lives long enough to grow old.
    clean: async () => {},
    trash: async (ctx) =>
      structuredClone({
        dashboards: [...rows.values()].flatMap(({ org, key, deleted, row }) =>
          org === ctx.orgId && deleted
            ? [{ key, dashboard: row, deletedBy: deleted.by, deletedAt: deleted.at }]
            : [],
        ),
        components: [...parts.values()].flatMap(({ org, ...part }) =>
          org === ctx.orgId ? [part] : [],
        ),
      }),
    async restore(ctx, id) {
      const entry = rows.get(id);
      if (!entry?.deleted || entry.org !== ctx.orgId) return reject("not_found");
      if (!isReadyKey(entry.key) && nameTaken(ctx.orgId, entry.row.createdBy, entry.row.name))
        return reject("conflict");
      entry.deleted = null;
    },
    async purge(_ctx, id) {
      rows.delete(id);
    },
    async purgeComponent(_ctx, id) {
      parts.delete(id);
    },
    states: async (ctx) => structuredClone([...statesOf(ctx).values()]),
    async setState(ctx, dashboardId, change) {
      const own = statesOf(ctx);
      if ("isDefault" in change && change.isDefault)
        for (const [id, state] of own) own.set(id, { ...state, isDefault: false });
      const { filter, ...state } = {
        ...(own.get(dashboardId) ?? { dashboardId, favorite: false, isDefault: false }),
        ...("viewed" in change ? { viewedAt: new Date().toISOString() } : structuredClone(change)),
      } as Omit<DashboardUserState, "filter"> & { filter?: Criteria | null };
      own.set(dashboardId, { ...state, ...(filter ? { filter } : {}) });
    },
  };
}
