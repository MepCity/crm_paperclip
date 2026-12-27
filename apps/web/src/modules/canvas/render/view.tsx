"use client";

import type { CanvasStyle, EditorPart, PartOf, SealedPart } from "@crm/core/canvas/model";
import type { CanvasState } from "@crm/core/canvas/rules";
import { ChevronDown } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import type { UiLanguage } from "@/i18n/resolve-language";
import { CANVAS_ICON_VIEWS } from "./icons";
import type { CanvasStore } from "./store";
import { columnGap, cssOf, pageCss, placeOf } from "./style";
import { textIn } from "./text";
import "@/components/parts.css";

/** Draws the parts that show data. A page, a list row and the editor each bring their own. */
export interface CanvasParts {
  homeComponent?(part: PartOf<"homeComponent">): ReactNode;
  field(part: PartOf<"field">): ReactNode;
  related?(part: PartOf<"related">): ReactNode;
  block?(part: PartOf<"block">): ReactNode;
  button(part: PartOf<"button">): ReactNode;
  image(part: PartOf<"image">): ReactNode;
  sealed?(part: SealedPart): ReactNode;
  /** Parts of interface components, and their texts with the expressions filled in. */
  element?(part: PartOf<"element">): ReactNode;
  text?(text: string): string;
}

interface View {
  store: CanvasStore;
  parts: CanvasParts;
  language: UiLanguage;
  state?: CanvasState;
  /** Hidden parts that a rule shows. */
  shown?: ReadonlySet<string>;
  /** The editor draws hidden parts too. */
  editing?: boolean;
  partDecoration?(id: string): string | undefined;
  /** The printed sheet shows every visible tab and opens collapsible sections. */
  staticContent?: boolean;
  revealTabs?: ReadonlyMap<string, string>;
  expandSections?: ReadonlySet<string>;
  revealToken?: object;
}
const ViewContext = createContext<View | null>(null);
function useView(): View {
  const view = useContext(ViewContext);
  if (!view) throw new Error("A canvas part needs a sheet.");
  return view;
}

const LEAVES = new Set<EditorPart["type"]>([
  "text",
  "icon",
  "image",
  "line",
  "button",
  "field",
  "sealed",
]);

const isLeaf = (part: EditorPart) =>
  LEAVES.has(part.type) || (part.type === "element" && part.element.kind === "button");

export function CanvasSheet({
  as: Tag = "div",
  className,
  style,
  rootProps,
  ...view
}: View & {
  as?: "div" | "li";
  className?: string;
  style?: CSSProperties;
  rootProps?: Readonly<Record<string, unknown>>;
}) {
  const page = useSyncExternalStore(
    view.store.subscribe,
    () => view.store.get().page,
    () => view.store.get().page,
  );
  const root = useSyncExternalStore(
    view.store.subscribe,
    () => view.store.get().root,
    () => view.store.get().root,
  );
  return (
    <ViewContext.Provider value={view}>
      <Tag
        {...rootProps}
        className={`canvas-sheet ${className ?? ""}`}
        style={{ ...pageCss(page), ...style }}
      >
        <Children ids={root} />
      </Tag>
    </ViewContext.Provider>
  );
}

/** Parts without a sheet of their own around them, such as the cell of a table. */
export function CanvasCell({ ids, ...view }: View & { ids: readonly string[] }) {
  return (
    <ViewContext.Provider value={view}>
      <Children ids={ids} />
    </ViewContext.Provider>
  );
}

const Children = ({ ids }: { ids: readonly string[] }) =>
  ids.map((id) => <Part key={id} id={id} />);

const Part = memo(function Part({ id }: { id: string }) {
  const view = useView();
  const { store, state, shown, editing } = view;
  const part = useSyncExternalStore(
    store.subscribe,
    () => store.get().nodes[id],
    () => store.get().nodes[id],
  );
  if (!part) return null;
  if (state?.hidden.has(id)) return null;
  const isHidden = "hidden" in part && part.hidden === true && !shown?.has(id);
  if (isHidden && !editing) return null;
  const ruled = state?.styles.get(id);
  const style = cssOf(ruled ? { ...part.style, ...ruled } : part.style);
  return (
    <Drawn
      part={part}
      ruled={ruled}
      root={{
        "data-part": id,
        ...(isHidden ? { "data-part-hidden": true } : {}),
        style,
        className: [isLeaf(part) ? "" : "canvas-wide", view.partDecoration?.(id)]
          .filter(Boolean)
          .join(" "),
      }}
    />
  );
});

interface Root {
  "data-part": string;
  "data-part-hidden"?: boolean;
  className: string;
  style: CSSProperties | undefined;
}

function Drawn({ part, root, ruled }: { part: EditorPart; root: Root; ruled?: CanvasStyle }) {
  const { parts, language, editing } = useView();
  const named = (name: string) => `${name} ${root.className}`.trim();
  switch (part.type) {
    case "section":
      return <Section part={part} root={{ ...root, className: named("canvas-section") }} />;
    case "box":
      return (
        <div
          {...root}
          className={named("canvas-box")}
          data-direction={part.direction}
          data-wrap={part.wrap}
          data-align={part.align}
          style={{
            gap: part.gap,
            alignItems: FLEX[part.align],
            justifyContent: FLEX[part.justify],
            ...root.style,
          }}
        >
          <Children ids={part.children} />
        </div>
      );
    case "grid":
    case "table":
      return (
        <div
          {...root}
          className={named(part.type === "grid" ? "canvas-grid" : "canvas-table")}
          style={
            {
              "--canvas-columns": part.columns,
              ...(part.type === "grid" ? { gap: part.gap } : {}),
              ...root.style,
            } as CSSProperties
          }
        >
          <Children ids={part.children} />
        </div>
      );
    case "tabs":
      return <TabGroup part={part} root={{ ...root, className: named("canvas-tabs") }} />;
    // Drawn by its tab group and by its table.
    case "tab":
    case "column":
      return null;
    case "text":
      return (
        <p {...root} className={named("canvas-text")}>
          {parts.text?.(textIn(part.content, language)) ?? textIn(part.content, language)}
        </p>
      );
    case "icon": {
      const Icon = CANVAS_ICON_VIEWS[part.icon];
      return (
        <span {...root} className={named("canvas-icon")} aria-hidden>
          <Icon width={part.size} height={part.size} />
        </span>
      );
    }
    case "line":
      return (
        <hr
          {...root}
          className={named("canvas-line")}
          data-direction={part.direction}
          style={{
            [part.direction === "horizontal" ? "height" : "width"]: part.thickness,
            ...root.style,
          }}
        />
      );
    case "field": {
      const align = ruled?.align ?? part.style?.align;
      return (
        <div
          {...root}
          className={named("canvas-leaf canvas-field")}
          data-label={part.label}
          data-align={align}
          data-field={part.field}
          data-field-icon={part.icon}
        >
          {parts.field(ruled ? withValueStyle(part, ruled) : part)}
        </div>
      );
    }
    case "button": {
      const style = ruled ? { ...part.style, ...ruled } : part.style;
      return (
        <div {...root} style={cssOf(placeOf(style))} className={named("canvas-leaf")}>
          {parts.button({ ...part, style })}
        </div>
      );
    }
    case "image":
      return (
        <div {...root} className={named("canvas-leaf canvas-picture")} data-image={part.image}>
          {parts.image(part)}
        </div>
      );
    case "related":
      return (
        <div {...root} className={named("canvas-leaf")}>
          {parts.related?.(part)}
        </div>
      );
    case "block":
      return (
        <div {...root} className={named("canvas-leaf")} data-block={part.block}>
          {parts.block?.(part)}
        </div>
      );
    case "homeComponent":
      return (
        <div
          {...root}
          className={named("canvas-home-card")}
          data-chart={
            ["dashboard", "report", "pipeline"].includes(part.component.kind) || undefined
          }
        >
          {parts.homeComponent?.(part)}
        </div>
      );
    case "element":
      return (
        <div
          {...root}
          className={named("canvas-leaf")}
          data-component-ink={(ruled?.color ?? part.style?.color) ? true : undefined}
          data-component-fill={
            (ruled?.background ?? part.style?.background ?? part.style?.gradient) ? true : undefined
          }
        >
          {parts.element?.(part)}
        </div>
      );
    case "sealed":
      return editing ? (
        <div {...root} className={named("canvas-leaf")}>
          {parts.sealed?.(part)}
        </div>
      ) : null;
  }
}

const FLEX = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
  between: "space-between",
} as const;

/** The ink a rule gives a field is meant for its value, which may have an ink of its own. */
function withValueStyle(part: PartOf<"field">, ruled: CanvasStyle): PartOf<"field"> {
  const { fontSize, weight, color, italic, underline, strike } = ruled;
  const ink = Object.fromEntries(
    Object.entries({ fontSize, weight, color, italic, underline, strike }).filter(
      ([, value]) => value !== undefined,
    ),
  );
  return { ...part, valueStyle: { ...part.valueStyle, ...ink } };
}

function Section({ part, root }: { part: PartOf<"section">; root: Root }) {
  const { language, staticContent, expandSections } = useView();
  const [open, setOpen] = useState(true);
  const titleId = useId();
  const bodyId = useId();
  const title = part.title ? textIn(part.title, language) : "";
  return (
    <section {...root} aria-labelledby={title ? titleId : undefined}>
      {title ? (
        <h3 id={titleId} className="canvas-section-title" style={cssOf(part.titleStyle)}>
          {part.collapsible && !staticContent ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen(!open)}
            >
              <ChevronDown aria-hidden />
              {title}
            </button>
          ) : (
            title
          )}
        </h3>
      ) : null}
      {open || staticContent || expandSections?.has(part.id) || !title ? (
        <div id={bodyId} className="canvas-body" style={columnGap(part.gap ?? 8)}>
          <Children ids={part.children} />
        </div>
      ) : null}
    </section>
  );
}

function TabGroup({ part, root }: { part: PartOf<"tabs">; root: Root }) {
  const {
    store,
    state,
    shown,
    editing,
    language,
    staticContent,
    revealTabs,
    revealToken,
    partDecoration,
  } = useView();
  const nodes = useSyncExternalStore(
    store.subscribe,
    () => store.get().nodes,
    () => store.get().nodes,
  );
  const wanted = useSyncExternalStore(
    store.subscribe,
    () => store.openTab?.(part.id) ?? null,
    () => null,
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const baseId = useId();
  const reveal = revealTabs?.get(part.id);
  const [seen, setSeen] = useState<object | undefined>();
  if (reveal && revealToken && revealToken !== seen) {
    setSeen(revealToken);
    setChosen(reveal);
  }
  useEffect(() => {
    if (wanted) setChosen(wanted);
  }, [wanted]);
  const tabs = part.children.flatMap((id) => {
    const tab = nodes[id];
    if (tab?.type !== "tab" || state?.hidden.has(id)) return [];
    return tab.hidden && !editing && !shown?.has(id) ? [] : [tab];
  });
  if (staticContent)
    return (
      <div {...root}>
        {tabs.map((tab) => (
          <section key={tab.id} style={cssOf(state?.styles.get(tab.id) ?? tab.style)}>
            <h3 className="canvas-section-title">{textIn(tab.title, language)}</h3>
            <Children ids={tab.children} />
          </section>
        ))}
      </div>
    );
  const active = tabs.find((tab) => tab.id === chosen) ?? tabs[0];
  const move = (event: KeyboardEvent, index: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const next = step && tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    setChosen(next.id);
    document.getElementById(`${baseId}-${next.id}`)?.focus();
  };
  return (
    <div {...root}>
      <div role="tablist" className="canvas-tab-row">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`${baseId}-${tab.id}`}
            type="button"
            role="tab"
            data-tab={tab.id}
            data-part-hidden={tab.hidden || undefined}
            className={partDecoration?.(tab.id)}
            aria-selected={tab === active}
            aria-controls={`${baseId}-panel`}
            tabIndex={tab === active ? 0 : -1}
            onClick={() => setChosen(tab.id)}
            onKeyDown={(event) => move(event, index)}
          >
            {textIn(tab.title, language)}
          </button>
        ))}
      </div>
      {active ? (
        <div
          key={active.id}
          id={`${baseId}-panel`}
          role="tabpanel"
          aria-labelledby={`${baseId}-${active.id}`}
          data-part={active.id}
          className={`canvas-tab-panel ${partDecoration?.(active.id) ?? ""}`}
          style={cssOf(active.style)}
        >
          <Children ids={active.children} />
        </div>
      ) : null}
    </div>
  );
}
