"use client";

import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards/types";
import { type CSSProperties, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentFilterButton, type ComponentFiltering } from "./component-filter";
import { ComponentView } from "./component-view";
import { componentTitle } from "./labels";
import type { ComponentResult, RecordsRequest } from "./port";

const COLUMNS = 12;
const ROW_HEIGHT = 120;
const GAP = 14;
const DRAG_TYPE = "application/x-dashboard-component";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const resized = (component: DashboardComponent, width: number, height: number) => ({
  ...component,
  width: clamp(width, 2, COLUMNS),
  height: clamp(height, 1, 6),
});
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(clamp(to, 0, next.length), 0, item);
  return next;
}

/** The components in twelve columns. With `editing` they can be moved, resized and changed. */
export function ComponentGrid({
  components,
  results,
  period,
  readyMade = false,
  recordsHref,
  onRefresh,
  filtering,
  editing,
}: {
  components: readonly DashboardComponent[];
  results: Readonly<Record<string, ComponentResult>>;
  period: DashboardPeriod | null;
  readyMade?: boolean;
  recordsHref: ((request: RecordsRequest) => string) | null;
  onRefresh(id: string): void;
  /** Undefined while a dashboard is only being built. */
  filtering?: ComponentFiltering;
  editing: {
    onChange(components: DashboardComponent[]): void;
    onEdit(component: DashboardComponent): void;
    onClone(component: DashboardComponent): void;
  } | null;
}) {
  const t = useUiTranslations();
  const grid = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<DashboardComponent | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  /** Size under the pointer; stored when it is released. */
  const [sizing, setSizing] = useState<DashboardComponent | null>(null);
  const replace = (next: DashboardComponent) =>
    editing?.onChange(components.map((item) => (item.id === next.id ? next : item)));

  function startResize(component: DashboardComponent, event: React.PointerEvent<HTMLElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    const column = ((grid.current?.clientWidth ?? 0) + GAP) / COLUMNS;
    const { clientX, clientY, pointerId } = event;
    let next = component;
    handle.setPointerCapture(pointerId);
    const move = (at: PointerEvent) => {
      next = resized(
        component,
        component.width + Math.round((at.clientX - clientX) / column),
        component.height + Math.round((at.clientY - clientY) / (ROW_HEIGHT + GAP)),
      );
      setSizing(next);
    };
    const stop = (at: Event) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      setSizing(null);
      if (
        at.type === "pointerup" &&
        (next.width !== component.width || next.height !== component.height)
      )
        replace(next);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  return (
    <div
      ref={grid}
      className="grid grid-cols-12"
      style={{ gap: GAP, gridAutoRows: `minmax(${ROW_HEIGHT}px, auto)` }}
    >
      {components.map((component, index) => {
        const shown = sizing?.id === component.id ? sizing : component;
        const title = componentTitle(component.title, readyMade, t);
        const own = filtering?.values[component.id];
        const resize = (width: number, height: number) =>
          replace(resized(component, width, height));
        return (
          <section
            key={component.id}
            aria-label={title}
            style={
              {
                "--columns": shown.width,
                gridRow: `span ${shown.height}`,
                height: shown.height * ROW_HEIGHT + (shown.height - 1) * GAP,
              } as CSSProperties
            }
            className={`relative col-span-12 flex min-w-0 flex-col rounded-xl border bg-surface p-4 shadow-xs lg:[grid-column:span_var(--columns)] ${dragged && dragged !== component.id ? "border-dashed border-primary" : "border-border"} ${dragged === component.id ? "opacity-50" : ""}`}
            onDragOver={(event) => dragged && event.preventDefault()}
            onDrop={(event) => {
              const from = components.findIndex(
                ({ id }) => id === event.dataTransfer.getData(DRAG_TYPE),
              );
              if (from < 0 || from === index) return;
              event.preventDefault();
              editing?.onChange(moveItem(components, from, index));
            }}
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging has menu equivalents. */}
            <div
              className={`flex items-center justify-between gap-2 pb-2 ${editing ? "cursor-grab" : ""}`}
              draggable={editing !== null}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG_TYPE, component.id);
                event.dataTransfer.effectAllowed = "move";
                setDragged(component.id);
              }}
              onDragEnd={() => setDragged(null)}
            >
              <h2
                className="truncate text-xs font-bold tracking-wider text-text-muted"
                title={title}
              >
                {title}
              </h2>
              <span className="flex shrink-0 items-center print:hidden">
                {filtering && component.filter && (
                  <ComponentFilterButton
                    // Conditions of an older definition must not stay in the form.
                    key={JSON.stringify(component.filter)}
                    component={component}
                    title={title}
                    filtering={filtering}
                  />
                )}
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("modules.analytics.refreshComponent")}
                  onPress={() => onRefresh(component.id)}
                >
                  <Icons.refresh className="size-3.5" aria-hidden />
                </Button>
                {editing && (
                  <MenuTrigger>
                    <Button
                      variant="icon"
                      size="compact"
                      aria-label={t("dashboards.card.actions", { name: title })}
                    >
                      <Icons.ellipsis className="size-4" aria-hidden />
                    </Button>
                    <Menu
                      disabledKeys={[
                        ...(index === 0 ? ["earlier"] : []),
                        ...(index === components.length - 1 ? ["later"] : []),
                        ...(component.width >= COLUMNS ? ["wider"] : []),
                        ...(component.width <= 2 ? ["narrower"] : []),
                        ...(component.height >= 6 ? ["taller"] : []),
                        ...(component.height <= 1 ? ["shorter"] : []),
                      ]}
                    >
                      {(
                        [
                          ["edit", () => editing.onEdit(component)],
                          ["clone", () => editing.onClone(component)],
                          ["delete", () => setDeleting(component)],
                          [
                            "earlier",
                            () => editing.onChange(moveItem(components, index, index - 1)),
                          ],
                          ["later", () => editing.onChange(moveItem(components, index, index + 1))],
                          ["wider", () => resize(component.width + 1, component.height)],
                          ["narrower", () => resize(component.width - 1, component.height)],
                          ["taller", () => resize(component.width, component.height + 1)],
                          ["shorter", () => resize(component.width, component.height - 1)],
                        ] as const
                      ).map(([name, run]) => (
                        <MenuItem key={name} id={name} onAction={run}>
                          {t(`dashboards.card.${name}`)}
                        </MenuItem>
                      ))}
                    </Menu>
                  </MenuTrigger>
                )}
              </span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <ComponentView
                component={component}
                result={results[component.id]}
                readyMade={readyMade}
                period={period}
                own={own}
                link={
                  recordsHref &&
                  ((request) =>
                    recordsHref({
                      ...request,
                      component: component.id,
                      period,
                      ...(own ? { filter: own } : {}),
                    }))
                }
              />
            </div>
            {editing && (
              <button
                type="button"
                aria-label={t("dashboards.card.resize", { name: title })}
                className="absolute right-0 bottom-0 hidden size-5 cursor-nwse-resize touch-none lg:block print:hidden"
                onPointerDown={(event) => startResize(component, event)}
                onKeyDown={(event) => {
                  const step = {
                    ArrowRight: [1, 0],
                    ArrowLeft: [-1, 0],
                    ArrowDown: [0, 1],
                    ArrowUp: [0, -1],
                  }[event.key];
                  if (!step) return;
                  event.preventDefault();
                  resize(component.width + (step[0] ?? 0), component.height + (step[1] ?? 0));
                }}
              >
                <svg viewBox="0 0 20 20" className="text-text-muted" aria-hidden="true">
                  <path d="M16 8v8H8" fill="none" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </button>
            )}
          </section>
        );
      })}
      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("dashboards.deleteComponentTitle")}
        message={t("dashboards.deleteComponentText", { name: deleting?.title ?? "" })}
        confirmLabel={t("dashboards.card.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          const gone = deleting?.id;
          setDeleting(null);
          editing?.onChange(components.filter(({ id }) => id !== gone));
        }}
      />
    </div>
  );
}
