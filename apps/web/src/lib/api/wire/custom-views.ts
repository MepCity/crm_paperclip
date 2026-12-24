import {
  type ListView,
  MAX_SAVED_FILTER_NAME,
  type SavedListFilter,
  type ViewUserStateChange,
} from "@crm/core/records";
import { decodeViewInput, encodeView, invalid } from "./codec";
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
  return views.map((view) => {
    const state = byId.get(view.id);
    return {
      ...view,
      favorite: state?.favorite ?? false,
      userDefault: state?.isDefault ?? false,
      lastUsedAt: state?.lastUsedAt ?? null,
      savedFilters: state?.filters ?? [],
    };
  });
}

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
      await records.getView(module, viewId);
      await viewStates?.change(module, viewId, stateChange(await bodyOf(input)));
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
