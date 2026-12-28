"use client";

import type { SplitView, SplitViewInput, SplitViewList } from "@crm/core/split-views/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useListLayoutPreference } from "@/lib/preferences";

const PATH = "/crm/v2.2/split_views";
/** The open split view in the address of the list. */
export const SPLIT_PARAM = "split";

const splitViewsKey = (orgSlug: string, module: string) => [
  ...apiKeys.module(orgSlug, module),
  "splitViews",
];
const readSplitViews = async (orgSlug: string, module: string) =>
  (
    (await apiFetch(orgSlug, `${PATH}?module=${encodeURIComponent(module)}`)) as {
      data: SplitViewList;
    }
  ).data;

/** Whether the person sees a split view of the module; asked only when they turn to them. */
export function useHasSplitViews(module: string): () => Promise<boolean> {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return async () => {
    const { views } = await queryClient.fetchQuery({
      queryKey: splitViewsKey(orgSlug, module),
      queryFn: () => readSplitViews(orgSlug, module),
    });
    return views.length > 0;
  };
}

/** The saved split views of a module and the one on screen. */
export function useSplitViews(module: string) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  const queryKey = splitViewsKey(orgSlug, module);
  const query = useQuery({ queryKey, queryFn: () => readSplitViews(orgSlug, module) });
  const requested = useSearchParams().get(SPLIT_PARAM);
  const [last, setLast] = useListLayoutPreference(`split.view.${module}`, "");
  const views = query.data?.views ?? [];
  const defaultId = query.data?.defaultId ?? null;
  const byId = (id: string | null) => views.find((view) => view.id === id);
  const view = byId(requested) ?? byId(defaultId) ?? byId(last) ?? views[0];
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  /** The address keeps the choice for reload and Back; the person's last one opens next time. */
  function select(id: string) {
    setLast(id);
    const params = new URLSearchParams(window.location.search);
    params.set(SPLIT_PARAM, id);
    window.history.pushState(null, "", `${window.location.pathname}?${params}`);
  }
  async function save(input: SplitViewInput, stored?: SplitView): Promise<SplitView> {
    const { data } = (await apiFetch(orgSlug, stored ? `${PATH}/${stored.id}` : PATH, {
      method: stored ? "PUT" : "POST",
      body: stored ? { ...input, revision: stored.revision } : input,
    })) as { data: SplitView };
    // The saved view is known at once; the list itself is read again behind it.
    queryClient.setQueryData<SplitViewList>(queryKey, (known) => ({
      defaultId: known?.defaultId ?? null,
      views: stored
        ? (known?.views ?? []).map((view) => (view.id === data.id ? data : view))
        : [...(known?.views ?? []), data],
    }));
    void refresh();
    return data;
  }
  return {
    views,
    view,
    defaultId,
    loaded: query.data !== undefined,
    error: query.error,
    select,
    /** Opens this one the next time the list shows split views. */
    remember: setLast,
    save,
    async remove(ids: readonly string[]) {
      try {
        for (const id of ids) await apiFetch(orgSlug, `${PATH}/${id}`, { method: "DELETE" });
      } finally {
        await refresh();
      }
    },
    async setDefault(viewId: string | null) {
      await apiFetch(orgSlug, `${PATH}/default`, { method: "PUT", body: { module, viewId } });
      await refresh();
    },
  };
}

export const splitViewInput = ({
  module,
  name,
  sharing,
  basis,
  field,
  perPart,
  parts,
}: SplitView): SplitViewInput => ({ module, name, sharing, basis, field, perPart, parts });
