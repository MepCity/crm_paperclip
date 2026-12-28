// biome-ignore-all lint/a11y/noRedundantRoles: The phone layout uses flex rows, which can otherwise lose table semantics.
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
  /** The field that opens a record, when this list is displayed outside the editor. */
  openField?: string;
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
  openField,
  editing,
  isSelected,
  hover,
}: CanvasListProps & { hover: CSSProperties }) {
  const definition = useSyncExternalStore(store.subscribe, store.get, store.get);
  const columns = definition.root.flatMap((id) => {
    const part = definition.nodes[id];
    return part?.type === "column" && (editing || !part.hidden) ? [part] : [];
  });
  const primary = openField
    ? columns.find((column) => firstField(definition.nodes, column, openField))
    : undefined;
  const place = (column: PartOf<"column">): CSSProperties => {
    const { width, ...rest } = column.style ?? {};
    return {
      ...cssOf(rest),
      ...(width
        ? {
            width:
              column === primary
                ? `var(--canvas-phone-primary-width, ${width.value}${width.unit})`
                : `${width.value}${width.unit}`,
            minWidth:
              width.unit === "px"
                ? column === primary
                  ? `var(--canvas-phone-primary-width, ${width.value}px)`
                  : width.value
                : undefined,
          }
        : {}),
    };
  };
  return (
    <div className="canvas-table-scroll" data-canvas-list="table">
      <table
        role="table"
        data-phone-column-order={primary ? true : undefined}
        aria-label={label}
        className="canvas-table-list"
        style={{ ...hover, ...cssOf(definition.page.style), padding: undefined }}
      >
        <thead role="rowgroup">
          <tr role="row">
            {select ? (
              <th scope="col" role="columnheader" data-list-leading className="canvas-check">
                {selectAll}
              </th>
            ) : null}
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                role="columnheader"
                data-list-open-column={column === primary || undefined}
                data-sticky={column.sticky}
                style={{ ...place(column), ...cssOf(column.titleStyle) }}
              >
                {(column.title && textIn(column.title, language)) || columnLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const shown = shownRules(definition as CanvasDefinition, row.state);
            return (
              <tr
                key={row.id}
                role="row"
                className="canvas-row"
                data-selected={isSelected?.(row.id) || undefined}
              >
                {select ? (
                  <td role="cell" data-list-leading className="canvas-check">
                    {select(row)}
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td
                    key={column.id}
                    role="cell"
                    data-list-open-column={column === primary || undefined}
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

/** Finds the first field in a column, or a particular field when one is given. */
export function firstField(
  nodes: Readonly<Record<string, CanvasPart | { type: "sealed" }>>,
  column: PartOf<"column">,
  match?: string,
): string | null {
  const look = (ids: readonly string[]): string | null => {
    for (const id of ids) {
      const part = nodes[id];
      if (part?.type === "field" && (match === undefined || match === part.field))
        return part.field;
      const found = part && "children" in part ? look(part.children) : null;
      if (found) return found;
    }
    return null;
  };
  return look(column.children);
}
