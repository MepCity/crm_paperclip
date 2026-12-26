import {
  CANVAS_LIMITS,
  type CanvasPlace,
  type EditorDefinition,
  isSealedRule,
} from "@crm/core/canvas/model";
import { remove } from "./editor/tree";

const FORMAT = "crm-canvas";

export interface CanvasFile extends CanvasPlace {
  name: string;
  definition: unknown;
}

/** A design as a file for another organization. What its maker may not see is left out. */
export function toFile(place: CanvasPlace, name: string, definition: EditorDefinition): string {
  let whole = definition;
  for (const part of Object.values(definition.nodes))
    if (part.type === "sealed") whole = remove(whole, part.id);
  return JSON.stringify(
    {
      format: FORMAT,
      version: 1,
      kind: place.kind,
      module: place.module,
      listStyle: place.listStyle,
      name,
      definition: { ...whole, rules: whole.rules.filter((rule) => !isSealedRule(rule)) },
    },
    null,
    2,
  );
}

/** Null for anything that is not such a file; the definition itself is checked by the server. */
export function fromFile(text: string): CanvasFile | null {
  if (text.length > CANVAS_LIMITS.file) return null;
  try {
    const file = JSON.parse(text) as Record<string, unknown> | null;
    if (file?.format !== FORMAT || file.version !== 1) return null;
    const { kind, module, listStyle, name, definition } = file;
    if (typeof module !== "string" || typeof name !== "string" || !definition) return null;
    if (
      kind === "detail" ||
      kind === "form" ||
      kind === "print" ||
      kind === "home" ||
      kind === "templates"
    )
      return { kind, module, layoutId: null, listStyle: null, name, definition };
    if (
      kind === "list" &&
      (listStyle === "table" || listStyle === "tile" || listStyle === "custom")
    )
      return { kind, module, layoutId: null, listStyle, name, definition };
    return null;
  } catch {
    return null;
  }
}

export function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "canvas"}.canvas.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
