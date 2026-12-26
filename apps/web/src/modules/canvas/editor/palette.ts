import type { Draft } from "@crm/core/canvas/build";
import { row, stack } from "@crm/core/canvas/build";
import { type CanvasText, isFormCanvas } from "@crm/core/canvas/model";
import { english, turkish } from "@/i18n/catalogs";
import type { Kind } from "./tree";

export type PaletteId =
  | "section"
  | "row"
  | "stack"
  | "grid"
  | "table"
  | "tabs"
  | "column"
  | "text"
  | "icon"
  | "image"
  | "button"
  | "line"
  | "tab";

const text = (key: keyof typeof english.canvas.fresh): CanvasText => ({
  text: english.canvas.fresh[key],
  en: english.canvas.fresh[key],
  tr: turkish.canvas.fresh[key],
});
const tab = (): Draft => ({ type: "tab", title: text("tab"), children: [] });

const NEW: Readonly<Record<PaletteId, () => Draft>> = {
  section: () => ({ type: "section", title: text("section"), children: [] }),
  row: () => row([]),
  stack: () => stack([], { gap: 8 }),
  grid: () => ({ type: "grid", columns: 2, gap: 12, children: [] }),
  table: () => ({ type: "table", columns: 2, children: [] }),
  tabs: () => ({ type: "tabs", children: [tab(), tab()] }),
  tab,
  column: () => ({ type: "column", title: text("column"), children: [] }),
  text: () => ({ type: "text", content: text("text") }),
  icon: () => ({ type: "icon", icon: "star", size: 20 }),
  image: () => ({ type: "image", image: "record", size: 48, round: true }),
  button: () => ({ type: "button", action: "link", look: "primary", caption: text("button") }),
  line: () => ({ type: "line", direction: "horizontal", thickness: 1 }),
};
export const freshPart = (id: PaletteId): Draft => NEW[id]();

/** What the Components panel offers for this kind of design. */
export function paletteFor({ kind, listStyle }: Kind): readonly PaletteId[] {
  if (kind === "component")
    return ["section", "row", "stack", "grid", "tabs", "text", "icon", "line"];
  if (kind === "home")
    return ["section", "row", "stack", "grid", "tabs", "text", "icon", "image", "line", "button"];
  if (isFormCanvas(kind))
    return ["section", "row", "stack", "table", "tabs", "text", "icon", "image", "line"];
  if (kind === "detail" || kind === "print")
    return ["section", "row", "stack", "grid", "table", "tabs", "text", "icon", "image", "line"];
  if (listStyle === "table") return ["column", "row", "stack", "text", "icon", "image", "line"];
  return ["row", "stack", "grid", "section", "text", "icon", "image", "line"];
}
