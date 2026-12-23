import type { CanvasPlace, ListStyle } from "@crm/core/canvas/model";
import type { useUiTranslations } from "@/i18n/client-provider";

type Translate = ReturnType<typeof useUiTranslations>;

/** A ready-made design is called in the language of whoever looks, until somebody renames it. */
export const designName = (
  t: Translate,
  design: { name: string; readyKey: string | null; listStyle: ListStyle | null },
): string =>
  design.readyKey && design.listStyle ? t(`canvas.readyNames.${design.listStyle}`) : design.name;

/** Address of the editor for a new design. */
export function newDesignPath(orgSlug: string, place: CanvasPlace): string {
  const query = new URLSearchParams({ kind: place.kind, module: place.module });
  if (place.layoutId) query.set("layout", place.layoutId);
  if (place.listStyle) query.set("style", place.listStyle);
  return `/crm/${orgSlug}/settings/canvas/new?${query}`;
}
