"use client";

import type { CanvasDefinition, CanvasPart, PartOf } from "@crm/core/canvas/model";
import { type CanvasState, shownByRule } from "@crm/core/canvas/rules";
import { type CSSProperties, type ReactNode, useSyncExternalStore } from "react";
import type { UiLanguage } from "@/i18n/resolve-language";
import type { CanvasStore } from "./store";
import { cssOf } from "./style";
import { textIn } from "./text";
import { CanvasCell, type CanvasParts, CanvasSheet } from "./view";

export interface CanvasRow {
  id: string;
  /** Name of the record, for the box that chooses it. */
  label: string;
  parts: CanvasParts;
  state: CanvasState;
}
export interface CanvasListProps {
  store: CanvasStore;
  rows: readonly CanvasRow[];
  language: UiLanguage;
  listStyle: "table" | "tile" | "custom";
  label: string;
  /** The box in front of a row. */
  select?: (row: CanvasRow) => ReactNode;
  selectAll?: ReactNode;
  /** The heading of a column that has none of its own. */
  columnLabel: (column: PartOf<"column">) => string;
  editing?: boolean;
  /** Whole rows somebody has chosen. */
  isSelected?: (id: string) => boolean;
}

const shownRules = (definition: Pick<CanvasDefinition, "rules">, state: CanvasState) =>
  shownByRule(definition, state);

/** The records of a list, each drawn by the design. */
export function CanvasList(props: CanvasListProps) {
  const { store, rows, language, listStyle, label, select, editing, isSelected } = props;
  const page = useSyncExternalStore(
    store.subscribe,
    () => store.get().page,
    () => store.get().page,
  );
  const hover = {
    "--canvas-base": page.style?.background,
    "--canvas-hover": page.hover?.background,
    "--canvas-hover-border": page.hover?.border,
  } as CSSProperties;
  if (listStyle === "table") return <TableList {...props} hover={hover} />;
  return (
    <ul
      aria-label={label}
      className={listStyle === "tile" ? "canvas-tiles" : "canvas-rows"}
      style={{ ...hover, "--canvas-tile": `${page.tileWidth ?? 300}px` } as CSSProperties}
      data-canvas-list={listStyle}
    >
      {rows.map((row) => (
        <li key={row.id} className="canvas-row" data-selected={isSelected?.(row.id) || undefined}>
          {select ? <span className="canvas-row-select">{select(row)}</span> : null}
          <CanvasSheet
            store={store}
            parts={row.parts}
            language={language}
            state={row.state}
            shown={shownRules(store.get() as CanvasDefinition, row.state)}
            editing={editing}
            className="canvas-row-sheet"
            style={{ backgroundColor: "var(--canvas-fill)" }}
          />
        </li>
      ))}
    </ul>
  );
}

function TableList({
  store,
  rows,
  language,
  label,
  select,
  selectAll,
  columnLabel,
  editing,
  isSelected,
  hover,
}: CanvasListProps & { hover: CSSProperties }) {
  const definition = useSyncExternalStore(store.subscribe, store.get, store.get);
  const columns = definition.root.flatMap((id) => {
    const part = definition.nodes[id];
    return part?.type === "column" && (editing || !part.hidden) ? [part] : [];
  });
  const place = (column: PartOf<"column">): CSSProperties => {
    const { width, ...rest } = column.style ?? {};
    return {
      ...cssOf(rest),
      ...(width
        ? {
            width: `${width.value}${width.unit}`,
            minWidth: width.unit === "px" ? width.value : undefined,
          }
        : {}),
    };
  };
  return (
    <div className="canvas-table-scroll" data-canvas-list="table">
      <table
        aria-label={label}
        className="canvas-table-list"
        style={{ ...hover, ...cssOf(definition.page.style), padding: undefined }}
      >
        <thead>
          <tr>
            {select ? <th className="canvas-check">{selectAll}</th> : null}
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                data-sticky={column.sticky}
                style={{ ...place(column), ...cssOf(column.titleStyle) }}
              >
                {(column.title && textIn(column.title, language)) || columnLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const shown = shownRules(definition as CanvasDefinition, row.state);
            return (
              <tr
                key={row.id}
                className="canvas-row"
                data-selected={isSelected?.(row.id) || undefined}
              >
                {select ? <td className="canvas-check">{select(row)}</td> : null}
                {columns.map((column) => (
                  <td
                    key={column.id}
                    data-part={column.id}
                    data-part-hidden={(column.hidden && !shown.has(column.id)) || undefined}
                    data-sticky={column.sticky}
                    style={{
                      padding: definition.page.style?.padding
                        ?.map((value) => `${value}px`)
                        .join(" "),
                      ...place(column),
                      ...cssOf(row.state.styles.get(column.id)),
                    }}
                  >
                    {row.state.hidden.has(column.id) ? null : (
                      <div className="canvas-cell">
                        <CanvasCell
                          ids={column.children}
                          store={store}
                          parts={row.parts}
                          language={language}
                          state={row.state}
                          shown={shown}
                          editing={editing}
                        />
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The first field in a column gives it its heading. */
export function firstField(
  nodes: Readonly<Record<string, CanvasPart | { type: "sealed" }>>,
  column: PartOf<"column">,
): string | null {
  const look = (ids: readonly string[]): string | null => {
    for (const id of ids) {
      const part = nodes[id];
      if (part?.type === "field") return part.field;
      const found = part && "children" in part ? look(part.children) : null;
      if (found) return found;
    }
    return null;
  };
  return look(column.children);
}
