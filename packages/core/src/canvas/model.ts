import type { z } from "zod";
import type { Criteria } from "../records/contract";
import { DEFAULT_PRINT } from "./print";
import type {
  pageSchema,
  partSchema,
  ruleSchema,
  sealedRuleSchema,
  sealedSchema,
  styleSchema,
  textSchema,
} from "./schema";

/** A page design is data of this shape and nothing else: no markup, no style text, no addresses. */

export const CANVAS_LIMITS = {
  parts: 500,
  depth: 12,
  bytes: 512 * 1024,
  rules: 50,
  versions: 50,
  designs: 300,
  templates: 10,
  home: 50,
  name: 80,
  text: 2000,
  /** Characters of an import file. */
  file: 1024 * 1024,
} as const;

export const CANVAS_KINDS = ["detail", "list", "form", "print", "templates", "home"] as const;
export type CanvasKind = (typeof CANVAS_KINDS)[number];
export const isFormCanvas = (kind: SheetKind["kind"]): boolean =>
  kind === "form" || kind === "templates";
export const hasCanvasLayout = (kind: CanvasKind): boolean =>
  kind === "detail" || isFormCanvas(kind);
export const CANVAS_HOME_MODULE = "Home";
export const FIELD_STATES = ["normal", "hover", "focus", "error", "disabled"] as const;
export const LIST_STYLES = ["custom", "tile", "table"] as const;
export type ListStyle = (typeof LIST_STYLES)[number];

export const CANVAS_ICONS = [
  "phone",
  "mail",
  "globe",
  "user",
  "users",
  "building",
  "briefcase",
  "calendar",
  "clock",
  "tag",
  "star",
  "check",
  "alert",
  "info",
  "money",
  "target",
  "pin",
  "file",
  "folder",
  "flag",
  "heart",
  "chart",
  "home",
  "cart",
  "package",
  "handshake",
  "message",
  "sparkles",
] as const;
export type CanvasIcon = (typeof CANVAS_ICONS)[number];

/** Pieces of the standard record page that are not a field, a related list or a button. */
export const CANVAS_BLOCKS = [
  "title",
  "status",
  "card",
  "tags",
  "timeline",
  "feeds",
  "scores",
  "lines",
] as const;
export type CanvasBlock = (typeof CANVAS_BLOCKS)[number];

export type CanvasStyle = z.infer<typeof styleSchema>;
export type CanvasText = z.infer<typeof textSchema>;
export type CanvasPart = z.infer<typeof partSchema>;
export type SealedPart = z.infer<typeof sealedSchema>;
export type CanvasPartType = CanvasPart["type"];
export type PartOf<T extends CanvasPartType> = Extract<CanvasPart, { type: T }>;
export type SealedRule = z.infer<typeof sealedRuleSchema>;
export type CanvasPage = z.infer<typeof pageSchema>;

export interface CanvasRule extends Omit<z.infer<typeof ruleSchema>, "criteria"> {
  criteria: Criteria;
}
export interface CanvasDefinition {
  version: 1;
  page: CanvasPage;
  /** Ids of the parts that lie on the sheet itself. */
  root: readonly string[];
  nodes: Readonly<Record<string, CanvasPart>>;
  rules: readonly CanvasRule[];
}
export type EditorPart = CanvasPart | SealedPart;
export type EditorRule = CanvasRule | SealedRule;
export interface EditorDefinition extends Omit<CanvasDefinition, "nodes" | "rules"> {
  nodes: Readonly<Record<string, EditorPart>>;
  rules: readonly EditorRule[];
}

export const isSealedRule = (rule: EditorRule): rule is SealedRule => "sealed" in rule;

/** What a sheet is laid out for: a design of a module, or an interface component (ADR 0041). */
export interface SheetKind {
  kind: CanvasKind | "component";
  listStyle: ListStyle | null;
}
/** What a design is for. */
export interface CanvasPlace {
  kind: CanvasKind;
  module: string;
  /** Record pages: the layout of the module it was made for. */
  layoutId: string | null;
  listStyle: ListStyle | null;
}

type ContainerType = "section" | "box" | "grid" | "table" | "tabs" | "tab" | "column";
export type ContainerPart = PartOf<ContainerType>;
export const childrenOf = (part: EditorPart | undefined): readonly string[] =>
  part && "children" in part ? part.children : [];
export const isContainer = (part: EditorPart | undefined): part is ContainerPart =>
  part !== undefined && "children" in part;

const LIST_PARTS: readonly EditorPart["type"][] = [
  "box",
  "grid",
  "section",
  "field",
  "text",
  "icon",
  "image",
  "line",
  "button",
  "sealed",
];
const DETAIL_PARTS: readonly EditorPart["type"][] = [
  ...LIST_PARTS,
  "table",
  "tabs",
  "related",
  "block",
];
const COLUMN_PARTS: readonly EditorPart["type"][] = LIST_PARTS.filter(
  (type) => type !== "section" && type !== "grid",
);

const COMPONENT_PARTS: readonly EditorPart["type"][] = [
  "section",
  "box",
  "grid",
  "tabs",
  "text",
  "icon",
  "line",
  "element",
];

/** Whether a part of `type` may lie in `parent`; `null` is the sheet itself. */
export function accepts(
  place: SheetKind,
  parent: EditorPart["type"] | null,
  type: EditorPart["type"],
): boolean {
  if (type === "tab") return parent === "tabs";
  if (parent === "tabs") return false;
  if (place.kind === "component") return COMPONENT_PARTS.includes(type);
  if (place.kind === "detail") return DETAIL_PARTS.includes(type);
  if (place.kind === "print") return type !== "button" && DETAIL_PARTS.includes(type);
  if (place.kind === "home")
    return (
      type === "homeComponent" ||
      type === "tabs" ||
      (type !== "field" && type !== "sealed" && LIST_PARTS.includes(type))
    );
  if (isFormCanvas(place.kind))
    // The panel offers no grid here; the ready-made design stands in one.
    return !["button", "related", "block"].includes(type) && DETAIL_PARTS.includes(type);
  if (place.listStyle === "table")
    return parent === null
      ? type === "column" || type === "sealed"
      : type !== "column" && COLUMN_PARTS.includes(type);
  return LIST_PARTS.includes(type);
}

export type TreeProblem = "missing" | "twice" | "loose" | "nesting" | "depth";

/** The first thing wrong with how the parts hang together; null when every one hangs once. */
export function treeProblem(
  definition: Pick<EditorDefinition, "root" | "nodes">,
  place: SheetKind,
): TreeProblem | null {
  const seen = new Set<string>();
  const walk = (
    ids: readonly string[],
    parent: EditorPart["type"] | null,
    depth: number,
  ): TreeProblem | null => {
    if (depth > CANVAS_LIMITS.depth && ids.length) return "depth";
    for (const child of ids) {
      if (seen.has(child)) return "twice";
      seen.add(child);
      const part = Object.hasOwn(definition.nodes, child) ? definition.nodes[child] : undefined;
      if (!part || part.id !== child) return "missing";
      if (!accepts(place, parent, part.type)) return "nesting";
      const inner = walk(childrenOf(part), part.type, depth + 1);
      if (inner) return inner;
    }
    return null;
  };
  return (
    walk(definition.root, null, 1) ??
    (seen.size === Object.keys(definition.nodes).length ? null : "loose")
  );
}

/** Every part with its parent, in reading order. */
export function walkParts(
  definition: Pick<EditorDefinition, "root" | "nodes">,
  visit: (part: EditorPart, parent: ContainerPart | null, depth: number) => void,
): void {
  const step = (ids: readonly string[], parent: ContainerPart | null, depth: number) => {
    for (const child of ids) {
      const part = definition.nodes[child];
      if (!part) continue;
      visit(part, parent, depth);
      if (isContainer(part)) step(part.children, part, depth + 1);
    }
  };
  step(definition.root, null, 1);
}

export const emptyDefinition = (place: SheetKind): CanvasDefinition => ({
  version: 1,
  page:
    place.kind === "detail"
      ? { style: { background: "#e9ebee", padding: [12, 12, 12, 12] }, gap: 12, maxWidth: null }
      : {
          style: { background: "#ffffff", padding: [12, 12, 12, 12] },
          gap: 8,
          maxWidth: null,
          ...(place.listStyle === "tile" ? { tileWidth: 300 } : {}),
          ...(place.kind === "print" ? { print: DEFAULT_PRINT } : {}),
        },
  root: [],
  nodes: {},
  rules: [],
});

export interface CanvasSummary extends CanvasPlace {
  id: string;
  name: string;
  /** Set while a ready-made list design keeps its ready-made name. */
  readyKey: string | null;
  enabled: boolean;
  revision: number;
  parts: number;
  rules: number;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  /** Profiles that see it. */
  profileIds: readonly string[];
  /** The module or layout it was made for is gone. */
  orphaned: boolean;
  templateId?: string | null;
  templateViews?: readonly TemplateViewSummary[];
}
export interface TemplateViewSummary {
  id: string;
  module: string;
  layoutId: string;
  saved: boolean;
  publishedName: string | null;
}
export interface CanvasForEditor extends CanvasSummary {
  definition: EditorDefinition;
}
export interface CanvasVersion {
  revision: number;
  name: string;
  savedBy: string | null;
  savedAt: string;
}
/** What a viewer gets. */
export interface CanvasView {
  id: string;
  name: string;
  readyKey: string | null;
  listStyle: ListStyle | null;
  definition: CanvasDefinition;
  /** Still uses the built-in list layout. */
  prepared?: boolean;
}
export type CanvasAssignments = Readonly<Record<string, string>>;
