import { ForbiddenError } from "@crm/core/errors";
import {
  ALL_VIEWS,
  type ListSettings,
  type ListView,
  MAX_CARRIED_VIEWS,
  MAX_SAVED_FILTER_NAME,
  type ModuleListSettings,
  type ModuleViewsChange,
  type SavedListFilter,
  type SortSpec,
  VIEW_TABS,
  type ViewListSettings,
  type ViewTab,
  type ViewUserStateChange,
} from "@crm/core/records";
import { decodeViewInput, encodeView, invalid } from "./codec";
import { decodeListSettings, MODULE_SETTINGS, VIEW_SETTINGS } from "./list-settings";
import type { Operation, OperationDeps } from "./operations";
import { bodyOf } from "./request-body";

const PATH = "/crm/v9/settings/custom_views";

/** Adds the reader's favourite, own default and last use to views of one module. */
export async function withUserStates(
  views: readonly ListView[],
  module: string,
  states: OperationDeps["viewStates"],
): Promise<readonly ListView[]> {
  if (!states) return views;
  const byId = new Map((await states.list(module)).map((state) => [state.viewId, state]));
  const ofModule = byId.get(ALL_VIEWS);
  const asDropdown = ofModule?.asDropdown ?? false;
  const locked = ofModule?.lockedReady ?? [];
  const binds = locked.length > 0 && !(await states.mayLockReady());
  return views.map((stored) => {
    const state = byId.get(stored.id);
    const view =
      stored.systemDefined && locked.includes(stored.id)
        ? { ...stored, readyLock: { binds } }
        : stored;
    return {
      ...view,
      favorite: state?.favorite ?? false,
      userDefault: state?.isDefault ?? false,
      lastUsedAt: state?.lastUsedAt ?? null,
      savedFilters: state?.filters ?? [],
      tab: state?.tab ?? null,
      tabAt: state?.tabAt ?? null,
      userSort: fixedFor(view) ? null : (state?.sort ?? null),
      asDropdown,
      settings: { ...ofModule?.settings, ...ownSettings(view, state?.settings) },
    };
  });
}

/** A locked view keeps its columns for those it is shared with; the rest stays their own. */
const ownSettings = (view: ListView, settings: ListSettings = {}): ListSettings => {
  if (!fixedFor(view)) return settings;
  const { columns: _, ...rest } = settings;
  return rest;
};

const moduleOf = (input: Parameters<Operation["run"]>[1]) =>
  input.params?.module || input.query.module || invalid("module");
const target = (input: Parameters<Operation["run"]>[1]) => ({
  module: moduleOf(input),
  viewId: input.params?.viewId || invalid("viewId"),
});
const one = async (input: Parameters<Operation["run"]>[1]) => {
  const body = (await bodyOf(input)) as { custom_views?: unknown } | undefined;
  const views = body?.custom_views;
  return Array.isArray(views) && views.length === 1
    ? decodeViewInput(views[0])
    : invalid("custom_views", "Send exactly one view.");
};
const saved = (view: ListView) => ({
  status: 200 as const,
  body: { custom_views: [encodeView(view)] },
});

function savedFilter(item: Partial<SavedListFilter> | null): SavedListFilter {
  const name = typeof item?.name === "string" ? item.name.trim() : "";
  if (
    typeof item?.id !== "string" ||
    !/^[\w-]{1,64}$/.test(item.id) ||
    !name ||
    name.length > MAX_SAVED_FILTER_NAME ||
    typeof item.value !== "object" ||
    item.value === null ||
    Array.isArray(item.value)
  )
    return invalid("save_filter");
  return { id: item.id, name, value: item.value };
}

function sortChoice(value: unknown): SortSpec {
  const sort = (value ?? {}) as Partial<SortSpec>;
  return typeof sort.field === "string" &&
    /^\w{1,140}$/.test(sort.field) &&
    (sort.order === "asc" || sort.order === "desc")
    ? { field: sort.field, order: sort.order }
    : invalid("sort");
}
const tabChoice = (value: unknown): ViewTab =>
  (VIEW_TABS as readonly unknown[]).includes(value) ? (value as ViewTab) : invalid("tab");

function moduleChange(body: unknown): ModuleViewsChange {
  const { as_dropdown, settings, carried, carried_settings, ...rest } = ((body as
    | object
    | undefined) ?? {}) as Record<string, unknown>;
  const given = [as_dropdown, settings, carried, carried_settings];
  if (Object.keys(rest).length || given.every((value) => value === undefined)) invalid("data");
  if (as_dropdown !== undefined && typeof as_dropdown !== "boolean") invalid("as_dropdown");
  if (carried !== undefined && (!Array.isArray(carried) || carried.length > MAX_CARRIED_VIEWS))
    invalid("carried");
  return {
    ...(as_dropdown === undefined ? {} : { asDropdown: as_dropdown as boolean }),
    ...(settings === undefined ? {} : { settings: decodeListSettings(settings, MODULE_SETTINGS) }),
    ...(carried_settings === undefined
      ? {}
      : {
          carriedSettings: decodeListSettings(carried_settings, MODULE_SETTINGS, {
            nulls: false,
          }) as ModuleListSettings,
        }),
    ...(carried === undefined
      ? {}
      : {
          carried: (carried as readonly unknown[]).map((item) => {
            const { id, tab, sort, settings: own } = (item ?? {}) as Record<string, unknown>;
            return {
              viewId: typeof id === "string" ? id : invalid("carried"),
              ...(tab === undefined ? {} : { tab: tabChoice(tab) }),
              ...(sort === undefined ? {} : { sort: sortChoice(sort) }),
              ...(own === undefined
                ? {}
                : {
                    settings: decodeListSettings(own, VIEW_SETTINGS, {
                      nulls: false,
                    }) as ViewListSettings,
                  }),
            };
          }),
        }),
  };
}

/** A locked view shows its columns and order to those it is shared with. */
const fixedFor = (view: ListView) =>
  Boolean((view.details?.locked && !view.editable) || view.readyLock?.binds);

const STATE_KEYS = { favorite: "favorite", default: "isDefault", used: "used" } as const;
function stateChange(body: unknown): ViewUserStateChange {
  const entries = Object.entries((body as object | undefined) ?? {});
  if (!entries.length) invalid("data");
  return Object.fromEntries(
    entries.map(([key, value]) => {
      if (key === "save_filter")
        return ["saveFilter", savedFilter(value as Partial<SavedListFilter> | null)];
      if (key === "delete_filter")
        return ["deleteFilter", typeof value === "string" && value ? value : invalid(key)];
      if (key === "tab") return ["tab", tabChoice(value)];
      if (key === "settings") return ["settings", decodeListSettings(value, VIEW_SETTINGS)];
      if (key === "sort") return ["sort", value === null ? null : sortChoice(value)];
      return key in STATE_KEYS && typeof value === "boolean"
        ? [STATE_KEYS[key as keyof typeof STATE_KEYS], value]
        : invalid(key);
    }),
  );
}

export const customViewOperations = {
  createView: {
    method: "POST",
    path: PATH,
    async run({ records }, input) {
      const module = moduleOf(input);
      const view = await one(input);
      return saved(await (records.createView?.(module, view) ?? invalid("module")));
    },
  },
  updateView: {
    method: "PATCH",
    path: `${PATH}/{viewId}`,
    async run({ records }, input) {
      const { module, viewId } = target(input);
      const view = await one(input);
      return saved(await (records.updateView?.(module, viewId, view) ?? invalid("module")));
    },
  },
  deleteView: {
    method: "DELETE",
    path: `${PATH}/{viewId}`,
    async run({ records }, input) {
      const { module, viewId } = target(input);
      await records.deleteView?.(module, viewId);
      return { status: 200, body: { custom_views: [{ id: viewId }] } };
    },
  },
  viewState: {
    method: "PUT",
    path: `${PATH}/{viewId}/state`,
    async run({ records, viewStates }, input) {
      const { module, viewId } = target(input);
      // Nobody can probe for or keep state on a view that is not theirs to see.
      const view = await records.getView(module, viewId);
      const change = stateChange(await bodyOf(input));
      if (change.sort || change.settings?.columns) {
        const [shown = view] = await withUserStates([view], module, viewStates);
        if (fixedFor(shown)) throw new ForbiddenError(undefined, "permission_denied");
      }
      await viewStates?.change(module, viewId, change);
      return { status: 200, body: { custom_views: [{ id: viewId }] } };
    },
  },
  viewStates: {
    method: "PUT",
    path: `${PATH}/state`,
    async run({ records, viewStates }, input) {
      const module = moduleOf(input);
      const listed = await withUserStates(await records.listViews(module), module, viewStates);
      const views = new Map(listed.map((view) => [view.id, view]));
      const { carried, ...change } = moduleChange(await bodyOf(input));
      await viewStates?.changeModule(module, {
        ...change,
        ...(carried
          ? {
              // A view that is gone, or was never theirs to see, is left behind.
              carried: carried.flatMap(({ sort, settings, ...item }) => {
                const view = views.get(item.viewId);
                if (!view) return [];
                return [
                  {
                    ...item,
                    ...(sort && !fixedFor(view) ? { sort } : {}),
                    ...(settings ? { settings: ownSettings(view, settings) } : {}),
                  },
                ];
              }),
            }
          : {}),
      });
      return { status: 200, body: { custom_views: [] } };
    },
  },
  viewLock: {
    method: "PUT",
    path: `${PATH}/{viewId}/lock`,
    async run({ records, viewStates }, input) {
      const { module, viewId } = target(input);
      const view = await records.getView(module, viewId);
      const { locked, ...rest } = ((await bodyOf(input)) ?? {}) as Record<string, unknown>;
      if (typeof locked !== "boolean" || Object.keys(rest).length) invalid("locked");
      if (!(await viewStates?.mayLockReady()))
        throw new ForbiddenError(undefined, "permission_denied");
      // The lock of a view somebody made is stored with that view.
      if (!view.systemDefined) invalid("viewId");
      await viewStates?.lockReady(module, { id: viewId, name: view.name }, locked as boolean);
      return { status: 200, body: { custom_views: [{ id: viewId }] } };
    },
  },
  viewShareSubjects: {
    method: "GET",
    path: `${PATH}/share_subjects`,
    async run({ shareSubjects }) {
      return { status: 200, body: (await shareSubjects?.()) ?? { users: [], roles: [] } };
    },
  },
} satisfies Record<string, Operation>;
