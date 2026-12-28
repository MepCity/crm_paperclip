"use client";

import type { KanbanView, ModuleApiName } from "@crm/core/records";
import { useKanbanViews } from "@/lib/api/client/hooks";
import { useListLayoutPreference } from "@/lib/preferences";

/** The saved Kanban view a module's board shows: the person's last choice, else the first one. */
export function useSelectedKanbanView(module: ModuleApiName): {
  views: readonly KanbanView[];
  view: KanbanView | undefined;
  /** False until the views have arrived; an empty list then means that there are none. */
  loaded: boolean;
  select: (id: string) => void;
} {
  const query = useKanbanViews(module);
  const [id, select] = useListLayoutPreference(`kanban.view.${module}`, "");
  const views = query.data ?? [];
  return {
    views,
    view: views.find((candidate) => candidate.id === id) ?? views[0],
    loaded: query.data !== undefined,
    select,
  };
}
