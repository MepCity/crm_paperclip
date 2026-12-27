"use client";

import type { ReportLevel } from "@crm/core/definitions";
import { isCategoryPath } from "@crm/core/definitions/report-categories";
import { isReportGroupable } from "@crm/core/definitions/report-fields";
import { compareText } from "@crm/core/text";
import { GripVertical } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { useCriteriaText } from "@/components/records/criteria/criteria-text";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ReportConditionsDialog } from "./report-dialogs";
import type { ReportDraftState } from "./report-draft";
import { ColumnsPanel, GroupsPanel, levelsOf, SummariesPanel } from "./report-field-panel";

export type OpenPanel = "columns" | "row" | "column" | "summaries";

export function Section({
  title,
  empty,
  edit,
  children,
}: {
  title: string;
  /** Shown while nothing is chosen. */
  empty: string | null;
  edit?: { label: string; open: () => void; isDisabled?: boolean };
  children?: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2 border-b border-border pb-4 last:border-b-0">
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {edit && (
          <Button
            variant="icon"
            aria-label={edit.label}
            isDisabled={edit.isDisabled ?? false}
            onPress={edit.open}
          >
            <Icons.fieldEdit className="size-4" aria-hidden />
          </Button>
        )}
      </header>
      {empty ? <p className="text-text-muted">{empty}</p> : children}
    </section>
  );
}

/** Rows that change their place with the mouse or the arrow keys. */
export function OrderedRows<T>({
  items,
  itemKey,
  name,
  onChange,
  children,
  reorder = true,
  renderItem,
  handleLabel,
}: {
  items: readonly T[];
  itemKey: (item: T) => string;
  name: (item: T) => string;
  onChange: (items: readonly T[]) => void;
  children?: (item: T, index: number) => ReactNode;
  reorder?: boolean;
  renderItem?: (item: T, index: number) => ReactNode;
  handleLabel?: (item: T, index: number) => string;
}) {
  const t = useUiTranslations();
  const [dragged, setDragged] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  /** A row that was moved with the keys keeps the focus. */
  const focus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelectorAll<HTMLElement>("[data-handle]")[focus.current]?.focus();
    focus.current = null;
  });
  const move = (from: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <ol ref={list} className="space-y-1">
      {items.map((item, index) => (
        <li
          key={itemKey(item)}
          draggable={reorder}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            setDragged(index);
          }}
          onDragEnd={() => setDragged(null)}
          onDragOver={(event) => dragged !== null && event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (dragged !== null && dragged !== index) move(dragged, index);
            setDragged(null);
          }}
          className={`rounded-md border border-border px-2 py-1 ${dragged === index ? "opacity-50" : ""}`}
        >
          <div className="flex items-center gap-2">
            {reorder && (
              <button
                type="button"
                data-handle
                aria-label={
                  handleLabel?.(item, index) ?? t("reports.moveFolder", { name: name(item) })
                }
                aria-keyshortcuts="ArrowUp ArrowDown"
                className="cursor-grab rounded-sm p-1 text-text-muted outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                onKeyDown={(event) => {
                  const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                  if (!step || !items[index + step]) return;
                  event.preventDefault();
                  focus.current = index + step;
                  move(index, index + step);
                }}
              >
                <GripVertical className="size-4" aria-hidden />
              </button>
            )}
            {renderItem ? (
              renderItem(item, index)
            ) : (
              <span className="min-w-0 flex-1 truncate">{name(item)}</span>
            )}
            {/* A finger scrolls the page instead of dragging the row. */}
            {reorder && (
              <span className="hidden shrink-0 pointer-coarse:flex">
                {([-1, 1] as const).map((step) => (
                  <Button
                    key={step}
                    variant="icon"
                    aria-label={t(
                      step < 0 ? "reports.builder.moveUp" : "reports.builder.moveDown",
                      {
                        name: name(item),
                      },
                    )}
                    isDisabled={!items[index + step]}
                    onPress={() => move(index, index + step)}
                  >
                    {step < 0 ? (
                      <Icons.chevronUp className="size-4" aria-hidden />
                    ) : (
                      <Icons.chevronDown className="size-4" aria-hidden />
                    )}
                  </Button>
                ))}
              </span>
            )}
          </div>
          {children?.(item, index)}
        </li>
      ))}
    </ol>
  );
}

/** The left side of the editor: what stands in the report, and which records. */
export function ReportSettings({
  state,
  panel,
  onPanel,
  joinedPart = false,
  sealedFilter = false,
}: {
  state: ReportDraftState;
  panel: OpenPanel | null;
  onPanel: (panel: OpenPanel | null) => void;
  joinedPart?: boolean;
  sealedFilter?: boolean;
}) {
  const t = useUiTranslations();
  const [filtering, setFiltering] = useState(false);
  const { draft, update, fields, label, labelOf } = state;
  const criteriaText = useCriteriaText(
    state.module,
    fields,
    Object.fromEntries(state.users.map(({ id, name }) => [id, name])),
  );
  const rows = levelsOf(draft.grouping, "row");
  const columns = levelsOf(draft.grouping, "column");
  const close = () => onPanel(null);
  const edit = (id: OpenPanel, title: string) => ({
    label: t("reports.builder.editSection", { name: title }),
    open: () => onPanel(id),
  });
  if (panel === "columns")
    return <ColumnsPanel state={state} onClose={close} joinedPart={joinedPart} />;
  if (panel === "summaries") return <SummariesPanel state={state} onClose={close} />;
  if (panel)
    return (
      <GroupsPanel
        key={panel}
        state={state}
        axis={panel}
        accepts={isReportGroupable}
        onClose={close}
      />
    );

  const groups = (axis: "row" | "column", levels: readonly ReportLevel[]) => {
    const title = t(`reports.builder.${axis}Groups`);
    const put = (next: readonly ReportLevel[]) =>
      update({ grouping: axis === "row" ? [...next, ...columns] : [...rows, ...next] });
    return (
      <Section
        title={title}
        empty={levels.length ? null : t("reports.builder.noGroup")}
        edit={edit(axis, title)}
      >
        <OrderedRows
          items={levels}
          itemKey={({ field }) => field}
          name={(level) =>
            level.unit
              ? `${label(level.field)}, ${t(`reports.builder.by.${level.unit}`)}`
              : label(level.field)
          }
          onChange={put}
        >
          {(level, index) =>
            !isCategoryPath(level.field) && (
              <select
                className={`${controlClass} mt-1 mb-1 ml-8`}
                aria-label={t(`reports.builder.${axis}Order`, { count: index + 1 })}
                value={`${level.by ?? "value"} ${level.direction}`}
                onChange={({ target }) => {
                  const [by, order] = target.value.split(" ");
                  const { by: _, ...plain } = level;
                  const next: ReportLevel = {
                    ...plain,
                    direction: order === "desc" ? "desc" : "asc",
                    ...(by === "summary" ? { by } : {}),
                  };
                  put(levels.map((item) => (item === level ? next : item)));
                }}
              >
                <option value="value asc">{t("reports.builder.asc")}</option>
                <option value="value desc">{t("reports.builder.desc")}</option>
                <option value="summary desc">{t("reports.builder.highestFirst")}</option>
                <option value="summary asc">{t("reports.builder.lowestFirst")}</option>
              </select>
            )
          }
        </OrderedRows>
      </Section>
    );
  };
  const columnsTitle = t("modules.definitionWrites.columns");
  const filtersTitle = t("modules.definitionWrites.filters");
  const summariesTitle = t("reports.builder.summaries");
  const criteria = state.input.criteria;
  const selectedView = draft.quickViewId
    ? (state.views.find(({ id }) => id === draft.quickViewId)?.label ??
      t("reports.builder.viewUnavailable"))
    : null;
  return (
    <>
      <Tabs className="p-4">
        <TabList
          className="report-settings-tabs w-fit max-w-full rounded-full border border-panel-border! p-(--size-record-tab-inset)"
          aria-label={t("modules.definitionWrites.builder")}
        >
          <Tab id="columns">{columnsTitle}</Tab>
          <Tab id="filters">{filtersTitle}</Tab>
        </TabList>
        <TabPanel id="columns" className="space-y-4">
          <Section
            title={columnsTitle}
            empty={draft.columns.length ? null : t("reports.builder.noGroup")}
            edit={edit("columns", columnsTitle)}
          >
            <OrderedRows
              items={draft.columns}
              itemKey={(column) => column}
              name={label}
              onChange={(next) => update({ columns: next })}
            />
          </Section>
          {!joinedPart && groups("row", rows)}
          {!joinedPart && groups("column", columns)}
          <Section
            title={summariesTitle}
            empty={draft.aggregates.length ? null : t("reports.builder.noGroup")}
            edit={edit("summaries", summariesTitle)}
          >
            <OrderedRows
              items={draft.aggregates}
              itemKey={(item) => `${item.function} ${item.field}`}
              name={(item) => t(`reports.aggregate.${item.function}`, { field: label(item.field) })}
              onChange={(aggregates) => update({ aggregates })}
            />
          </Section>
          {!joinedPart && (
            <Section title={t("reports.builder.sort")} empty={null}>
              <div className="flex flex-wrap gap-2">
                <select
                  className={`${controlClass} min-w-0 flex-1`}
                  aria-label={t("reports.builder.sort")}
                  value={draft.sort?.field ?? ""}
                  onChange={({ target }) =>
                    update({
                      sort: target.value
                        ? { field: target.value, direction: draft.sort?.direction ?? "asc" }
                        : null,
                    })
                  }
                >
                  <option value="">{t("reports.builder.none")}</option>
                  {[...fields]
                    .sort((a, b) => compareText(labelOf(a), labelOf(b)))
                    .map((field) => (
                      <option key={field.apiName} value={field.apiName}>
                        {labelOf(field)}
                      </option>
                    ))}
                </select>
                {draft.sort && (
                  <select
                    className={controlClass}
                    aria-label={t("reports.builder.sortDirection")}
                    value={draft.sort.direction}
                    onChange={({ target }) =>
                      draft.sort &&
                      update({
                        sort: {
                          ...draft.sort,
                          direction: target.value === "desc" ? "desc" : "asc",
                        },
                      })
                    }
                  >
                    <option value="asc">{t("reports.builder.asc")}</option>
                    <option value="desc">{t("reports.builder.desc")}</option>
                  </select>
                )}
              </div>
            </Section>
          )}
        </TabPanel>
        <TabPanel id="filters">
          <Section
            title={filtersTitle}
            empty={
              sealedFilter
                ? t("reports.joined.protectedFilter")
                : criteria || selectedView
                  ? null
                  : t("reports.builder.noFilter")
            }
            edit={{
              label: t("reports.builder.editSection", { name: filtersTitle }),
              open: () => setFiltering(true),
              isDisabled: sealedFilter,
            }}
          >
            {selectedView && (
              <p>
                {t("reports.builder.quickViewFilter")} — {selectedView}
              </p>
            )}
            {criteria && (
              <ul className="space-y-1">
                {criteriaText(criteria).map((line) => (
                  <li key={line} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </TabPanel>
      </Tabs>
      {filtering && (
        <ReportConditionsDialog
          state={state}
          onClose={() => setFiltering(false)}
          joinedPart={joinedPart}
        />
      )}
    </>
  );
}
