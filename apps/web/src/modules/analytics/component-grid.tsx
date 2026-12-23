"use client";

import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards/types";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentFilterButton, type ComponentFiltering } from "./component-filter";
import { ComponentView } from "./component-view";
import { type GridEditing, GridFrame } from "./grid-frame";
import { componentTitle } from "./labels";
import type { ComponentResult, RecordsRequest } from "./port";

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
  editing: GridEditing<DashboardComponent> | null;
}) {
  const t = useUiTranslations();
  return (
    <GridFrame
      items={components}
      titleOf={({ title }) => componentTitle(title, readyMade, t)}
      deleteMessage={(name) => t("dashboards.deleteComponentText", { name })}
      editing={editing}
      tools={(component, title) => (
        <>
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
        </>
      )}
    >
      {(component) => {
        const own = filtering?.values[component.id];
        return (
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
        );
      }}
    </GridFrame>
  );
}
