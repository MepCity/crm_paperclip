"use client";

import type { Draft } from "@crm/core/canvas/build";
import { field } from "@crm/core/canvas/build";
import {
  type CanvasBlock,
  type EditorDefinition,
  isFormCanvas,
  type ListStyle,
} from "@crm/core/canvas/model";
import { isSystemGiven } from "@crm/core/records";
import {
  Columns3,
  EyeOff,
  Image as ImageIcon,
  LayoutGrid,
  type LucideIcon,
  Minus,
  PanelTop,
  RectangleHorizontal,
  Rows3,
  Search,
  SquareStack,
  Star,
  StretchHorizontal,
  Table,
  Type,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { ModuleFacts } from "../module-facts";
import { partLabel } from "./labels";
import { freshPart, type PaletteId, paletteFor } from "./palette";
import { RulesPanel } from "./rules-panel";
import type { DragStart } from "./stage";
import type { EditorStore } from "./store";
import { clipOf, outline } from "./tree";

export type LeftTab = "data" | "components" | "layers" | "rules";

export interface LeftPanelProps {
  store: EditorStore;
  facts: ModuleFacts;
  listStyle: ListStyle | null;
  tab: LeftTab;
  homeData?: ReactNode;
  onAdd: (draft: Draft, label: string) => void;
  dragRef: RefObject<((start: DragStart, event: PointerEvent) => void) | null>;
  onKeyDown: (event: KeyboardEvent) => void;
  /** A rule to open at once, chosen in the settings. */
  openRule?: string;
}

export function LeftPanel(props: LeftPanelProps) {
  const { store } = props;
  const definition = useSyncExternalStore(store.subscribe, store.get, store.get);
  switch (props.tab) {
    case "data":
      return props.homeData ?? <DataPanel {...props} definition={definition} />;
    case "components":
      return <ComponentsPanel {...props} />;
    case "layers":
      return <LayersPanel {...props} definition={definition} />;
    case "rules":
      return <RulesPanel {...props} definition={definition} />;
  }
}

/** Something to add: a click puts it behind the chosen part, dragging puts it anywhere. */
export function Item({
  label,
  draft,
  icon,
  used,
  hint,
  onAdd,
  dragRef,
}: Pick<LeftPanelProps, "onAdd" | "dragRef"> & {
  label: string;
  draft: () => Draft;
  icon?: ReactNode;
  used?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      className="ce-item"
      data-used={used || undefined}
      onClick={() => onAdd(draft(), label)}
      onPointerDown={(event) => {
        const made = draft();
        dragRef.current?.({ type: made.type, label, clip: clipOf([made]) }, event);
      }}
    >
      {icon}
      <span>{label}</span>
      {hint ? <small>{hint}</small> : null}
    </button>
  );
}

function DataPanel({
  store,
  facts,
  listStyle,
  definition,
  onAdd,
  dragRef,
}: LeftPanelProps & { definition: EditorDefinition }) {
  const t = useUiTranslations();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"all" | "used" | "unused">("all");
  const used = useMemo(() => {
    const keys = new Set<string>();
    for (const part of Object.values(definition.nodes)) {
      if (part.type === "field") keys.add(`field:${part.field}`);
      if (part.type === "related") keys.add(`related:${part.list}`);
      if (part.type === "button") keys.add(`button:${part.action}`);
      if (part.type === "block") keys.add(`block:${part.block}`);
    }
    return keys;
  }, [definition.nodes]);
  const wanted = search.trim().toLocaleLowerCase("tr");
  const passes = (key: string, label: string) =>
    (!wanted || label.toLocaleLowerCase("tr").includes(wanted)) &&
    (show === "all" || used.has(key) === (show === "used"));
  const form = isFormCanvas(store.kind.kind);
  const print = store.kind.kind === "print";
  const pickedFields = facts.fields.filter((field) => {
    if (form) return !isSystemGiven(field) && (field.views.create || field.views.edit);
    if (print) return field.views.view;
    return true;
  });
  const labels = new Map(pickedFields.map((item) => [item.apiName, item.label]));
  const groups: {
    id: string;
    title: string;
    items: { key: string; label: string; draft: () => Draft }[];
  }[] = [
    ...facts.sections
      .filter((section) => !form || section.id !== "other")
      .map((section) => ({
        id: `section-${section.id}`,
        title: section.label,
        items: section.fields
          .filter((name) => labels.has(name))
          .map((name) => ({
            key: `field:${name}`,
            label: labels.get(name) ?? name,
            draft: () => field(name, { label: listStyle ? "none" : "top" }),
          })),
      })),
    ...(listStyle || form
      ? []
      : [
          {
            id: "blocks",
            title: t("canvas.editor.pagePieces"),
            items: facts.blocks.map((block: CanvasBlock) => ({
              key: `block:${block}`,
              label: t(`canvas.blocks.${block}`),
              draft: (): Draft => ({ type: "block", block }),
            })),
          },
          {
            id: "lists",
            title: t("canvas.editor.relatedLists"),
            items: facts.lists.map((list) => ({
              key: `related:${list.id}`,
              label: list.label,
              draft: (): Draft => ({ type: "related", list: list.id }),
            })),
          },
        ]),
    ...(!form && !print
      ? [
          {
            id: "actions",
            title: t("canvas.editor.buttons"),
            items: (listStyle
              ? facts.actions.filter((action) => ["edit", "clone"].includes(action.id))
              : facts.actions
            ).map((action) => ({
              key: `button:${action.id}`,
              label: action.label,
              draft: (): Draft => ({ type: "button", action: action.id, look: "secondary" }),
            })),
          },
        ]
      : []),
  ]
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => passes(item.key, item.label)),
    }))
    .filter((group) => group.items.length);
  return (
    <>
      <div className="ce-search">
        <Search aria-hidden width={14} height={14} />
        <input
          type="search"
          aria-label={t("canvas.editor.search")}
          placeholder={t("canvas.editor.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <fieldset className="ce-filter" aria-label={t("canvas.editor.show")}>
        {(["all", "used", "unused"] as const).map((id) => (
          <button key={id} type="button" aria-pressed={show === id} onClick={() => setShow(id)}>
            {t(`canvas.editor.filter.${id}`)}
          </button>
        ))}
      </fieldset>
      <div className="ce-list">
        {groups.map((group) => (
          <details key={group.id} open>
            <summary>{group.title}</summary>
            {group.items.map((item) => (
              <Item
                key={item.key}
                label={item.label}
                draft={item.draft}
                used={used.has(item.key)}
                hint={used.has(item.key) ? t("canvas.editor.used") : undefined}
                onAdd={onAdd}
                dragRef={dragRef}
              />
            ))}
          </details>
        ))}
        {groups.length ? null : <p className="ce-hint">{t("canvas.editor.nothingFound")}</p>}
      </div>
    </>
  );
}

const PALETTE_ICONS: Readonly<Record<PaletteId, LucideIcon>> = {
  section: PanelTop,
  row: StretchHorizontal,
  stack: Rows3,
  grid: LayoutGrid,
  table: Table,
  tabs: SquareStack,
  tab: SquareStack,
  column: Columns3,
  text: Type,
  icon: Star,
  image: ImageIcon,
  line: Minus,
  button: RectangleHorizontal,
};

export function ComponentsPanel({
  store,
  onAdd,
  dragRef,
  children,
}: Pick<LeftPanelProps, "store" | "onAdd" | "dragRef"> & { children?: ReactNode }) {
  const t = useUiTranslations();
  return (
    <div className="ce-list ce-palette">
      {paletteFor(store.kind).map((id) => {
        const Icon = PALETTE_ICONS[id];
        return (
          <Item
            key={id}
            label={t(`canvas.parts.${id}`)}
            draft={() => freshPart(id)}
            icon={<Icon aria-hidden width={18} height={18} />}
            onAdd={onAdd}
            dragRef={dragRef}
          />
        );
      })}
      {children}
    </div>
  );
}

/** Every part as a tree: the way to reach any of them with the keyboard. */
export function LayersPanel({
  store,
  facts,
  definition,
  onKeyDown,
}: Pick<LeftPanelProps, "store" | "facts" | "onKeyDown"> & { definition: EditorDefinition }) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const tree = useRef<HTMLDivElement>(null);
  const { selected } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const lines = useMemo(() => outline(definition), [definition]);
  useEffect(() => {
    tree.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, []);
  if (!lines.length) return <p className="ce-hint p-3">{t("canvas.editor.noLayers")}</p>;
  const at = lines.findIndex((line) => line.part.id === selected);
  return (
    <div
      ref={tree}
      role="tree"
      aria-label={t("canvas.editor.layers")}
      className="ce-list ce-layers"
      onKeyDown={(event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step || event.altKey || event.metaKey || event.ctrlKey) return onKeyDown(event);
        event.preventDefault();
        const next = lines[Math.min(lines.length - 1, Math.max(0, at + step))];
        if (!next) return;
        store.select(next.part.id);
        tree.current?.querySelector<HTMLElement>(`[data-layer="${next.part.id}"]`)?.focus();
      }}
    >
      {lines.map(({ part, depth }, index) => (
        <button
          key={part.id}
          type="button"
          role="treeitem"
          data-layer={part.id}
          aria-level={depth}
          aria-selected={part.id === selected}
          tabIndex={part.id === selected || (at < 0 && index === 0) ? 0 : -1}
          style={{ paddingInlineStart: 8 + depth * 12 }}
          onClick={() => store.select(part.id)}
        >
          <span>{partLabel(part, facts, t, language)}</span>
          {"hidden" in part && part.hidden ? (
            <EyeOff aria-label={t("canvas.props.hidden")} width={13} height={13} />
          ) : null}
        </button>
      ))}
    </div>
  );
}
