"use client";

import { fieldsOf } from "@crm/core/canvas/access";
import type { CanvasView, ListStyle } from "@crm/core/canvas/model";
import { useQuery } from "@tanstack/react-query";
import { createContext, useMemo } from "react";
import { apiFetch } from "@/lib/api/client/fetch";
import { isPhoneLayout, useListLayoutPreference } from "@/lib/preferences";
import { listCanvasPreference } from "./choice-cookie";
import { useRememberCanvasChoice } from "./remember-choice";

export interface ListCanvas {
  /** The designs that are switched on for this module. */
  designs: readonly CanvasView[];
  /** The module has a print design that is on. */
  print: boolean;
  loading: boolean;
  /** The design the list is drawn with; null for the module's own table. */
  active: CanvasView | null;
  /** A design is chosen, but not here yet. */
  pending: boolean;
  /** The chosen design was switched off or deleted. */
  gone: boolean;
  /** Fields the design needs next to the columns of the view. */
  fields: readonly string[];
  choose: (id: string | null) => void;
  save: (id: string) => void;
  designFor: (style: ListStyle) => CanvasView | undefined;
}
/** The presentation menu of the list reads this. */
export const ListCanvasContext = createContext<ListCanvas | null>(null);
const NO_FIELDS: readonly string[] = [];

/** The list designs of a module. The choice is remembered per person, like the presentation. */
export function useListCanvas(
  orgSlug: string,
  module: string,
  /** Off while the list is shown in another way. */
  shown: boolean,
): Omit<ListCanvas, "choose"> {
  const [chosen, save] = useListLayoutPreference(listCanvasPreference(module), "");
  const [custom, saveCustom] = useListLayoutPreference(
    `${listCanvasPreference(module)}.custom`,
    "",
  );
  const [tile, saveTile] = useListLayoutPreference(`${listCanvasPreference(module)}.tile`, "");
  const [table, saveTable] = useListLayoutPreference(`${listCanvasPreference(module)}.table`, "");
  const last = { custom, tile, table };
  const saveLast = { custom: saveCustom, tile: saveTile, table: saveTable };
  const remember = useRememberCanvasChoice(orgSlug);
  const query = useQuery({
    queryKey: ["canvas", orgSlug, "lists", module],
    queryFn: async () =>
      (await apiFetch(orgSlug, `/crm/v2.2/canvas/lists/${module}`)) as {
        designs?: CanvasView[];
        print?: boolean;
      },
    retry: false,
  });
  const designs = query.data?.designs ?? [];
  const active = (shown && chosen && designs.find((design) => design.id === chosen)) || null;
  const fields = useMemo(() => (active ? fieldsOf(active.definition) : NO_FIELDS), [active]);
  return {
    designs,
    print: query.data?.print ?? false,
    loading: query.isLoading,
    active,
    pending: shown && chosen !== "" && query.isLoading,
    gone: shown && chosen !== "" && query.isSuccess && !active,
    fields,
    designFor(style) {
      return (
        designs.find(
          (design) => design.listStyle === style && design.id === (last[style] || chosen),
        ) ??
        designs.find((design) => design.listStyle === style && design.readyKey) ??
        designs.find((design) => design.listStyle === style)
      );
    },
    save(design) {
      const previousStyle = designs.find((item) => item.id === chosen)?.listStyle;
      if (previousStyle && !last[previousStyle]) saveLast[previousStyle](chosen);
      const style = designs.find((item) => item.id === design)?.listStyle;
      if (style) saveLast[style](design);
      save(design);
      if (!isPhoneLayout()) remember({ module, design });
    },
  };
}
