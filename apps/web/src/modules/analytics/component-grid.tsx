"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import type { Criteria } from "@crm/core/records";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentFilterButton, type ComponentFiltering } from "./component-filter";
import { ComponentView } from "./component-view";
import { CARD_HOVER_CONTROL, type GridEditing, GridFrame } from "./grid-frame";
import { componentTitle } from "./labels";
import type { ComponentResult, RecordsRequest } from "./port";

/** The components in twelve columns. With `editing` they can be moved, resized and changed. */
export function ComponentGrid({
  components,
  results,
  recordsHref,
  onRefresh,
  filtering,
  wide,
  editing,
  entries,
  alone,
  starred = [],
}: {
  components: readonly DashboardComponent[];
  results: Readonly<Record<string, ComponentResult>>;
  recordsHref: ((request: RecordsRequest) => string) | null;
  onRefresh(id: string): void;
  /** Undefined while a dashboard is only being built. */
  filtering?: ComponentFiltering;
  /** What the whole dashboard is narrowed by, and the components it does not reach. */
  wide?: { criteria: Criteria; unfiltered: readonly string[] } | undefined;
  editing: GridEditing<DashboardComponent> | null;
  entries?(component: DashboardComponent): ReactNode;
  /** The only component on paper. */
  alone?: string | null;
  /** Components this person marked as favorites. */
  starred?: readonly string[];
}) {
  const t = useUiTranslations();
  return (
    <GridFrame
      items={components}
      titleOf={({ title }) => componentTitle(title, t)}
      deleteMessage={(name) => t("dashboards.deleteComponentText", { name })}
      editing={editing}
      entries={entries}
      alone={alone ?? null}
      tools={(component, title) => (
        <>
          {starred.includes(component.id) && (
            <span role="img" aria-label={t("dashboards.isFavorite")} className="text-primary">
              ★
            </span>
          )}
          {wide?.unfiltered.includes(component.id) && (
            <span
              role="img"
              aria-label={t("dashboards.wide.unfiltered", { name: title })}
              title={t("dashboards.wide.unfiltered", { name: title })}
            >
              <Icons.warning className="size-3.5 text-warning" aria-hidden />
            </span>
          )}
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
            className={CARD_HOVER_CONTROL}
            onPress={() => onRefresh(component.id)}
          >
            <Icons.refresh className="size-3.5" aria-hidden />
          </Button>
        </>
      )}
    >
      {(component) => {
        const own = filtering?.values[component.id];
        return (
          <ComponentView
            component={component}
            result={results[component.id]}
            own={own}
            link={
              recordsHref &&
              ((request) =>
                recordsHref({
                  ...request,
                  component: component.id,
                  ...(own ? { filter: own } : {}),
                  ...(wide ? { wide: wide.criteria } : {}),
                }))
            }
          />
        );
      }}
    </GridFrame>
  );
}
