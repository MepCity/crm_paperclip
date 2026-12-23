"use client";

import type { HomeComponent } from "@crm/core/home-pages/model";
import { searchKey } from "@crm/core/text";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { componentTitle, dashboardTitle } from "@/modules/analytics/labels";
import { ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";
import type { HomeChoices } from "./port";

export const HOME_DRAG_TYPE = "application/x-home-component";
/** A component before it has a place on the page. */
export type NewHomeComponent = HomeComponent extends infer C
  ? C extends HomeComponent
    ? Omit<C, "id">
    : never
  : never;

const TABS = ["dashboards", "views", "widgets", "kiosks", "reports", "agents", "advanced"] as const;
const ADVANCED: readonly NewHomeComponent[] = [
  { kind: "activities", title: "", width: 12, height: 3 },
  { kind: "pipeline", title: "", width: 6, height: 3 },
  { kind: "text", title: "", html: "", width: 4, height: 2 },
  { kind: "links", title: "", links: [], width: 4, height: 2 },
];
type PaletteTab = (typeof TABS)[number];
interface Group {
  id: string;
  name: string | null;
  items: { name: string; component: NewHomeComponent }[];
}

/** Everything that can be put on the page, by kind. An entry is added by press or by dragging. */
export function ComponentPalette({
  orgSlug,
  isFull,
  onAdd,
}: {
  orgSlug: string;
  isFull: boolean;
  onAdd(component: NewHomeComponent): void;
}): ReactNode {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [tab, setTab] = useState<PaletteTab>("dashboards");
  const [search, setSearch] = useState("");
  const { data, isError, refetch } = useQuery({
    queryKey: ["home-choices", orgSlug],
    queryFn: async () => (await apiFetch(orgSlug, "/crm/v2.2/home_choices")) as HomeChoices,
  });

  function groupsOf(choices: HomeChoices): Group[] {
    switch (tab) {
      case "dashboards":
        return choices.dashboards.map((dashboard) => ({
          id: dashboard.id,
          name: dashboardTitle(dashboard, t),
          items: dashboard.components.map(({ id, title }) => ({
            name: componentTitle(title, dashboard.id === ORG_OVERVIEW_ID, t),
            component: {
              kind: "dashboard",
              title: "",
              dashboardId: dashboard.id,
              componentId: id,
              width: 4,
              height: 3,
            },
          })),
        }));
      case "views":
        return choices.modules.map(({ apiName, views }) => ({
          id: apiName,
          name: display.getModulePlural(apiName),
          items: views.map(({ id, name, systemDefined }) => ({
            name: display.getNamedLabel(name, !systemDefined),
            component: {
              kind: "view",
              title: "",
              module: apiName,
              viewId: id,
              width: 6,
              height: 3,
            },
          })),
        }));
      case "reports":
        return [
          {
            id: tab,
            name: null,
            items: choices.reports.map(({ id, name, readyMade }) => ({
              name: readyMade ? t(`reports.readyMade.${id}` as MessageKey) : name,
              component: { kind: "report", title: "", reportId: id, width: 6, height: 3 },
            })),
          },
        ];
      case "kiosks":
        return [
          {
            id: tab,
            name: null,
            items: choices.kiosks.map(({ id, title }) => ({
              name: title,
              component: { kind: "kiosk", title: "", placeId: id, width: 3, height: 1 },
            })),
          },
        ];
      case "advanced":
        return [
          {
            id: tab,
            name: null,
            items: ADVANCED.map((component) => ({
              name: t(`homePages.kinds.${component.kind}`),
              component,
            })),
          },
        ];
      default:
        // This application has neither widgets nor agents.
        return [];
    }
  }
  const all = data ? groupsOf(data) : [];
  const wanted = searchKey(search);
  const groups = all
    .map((group) => ({
      ...group,
      items:
        group.name && searchKey(group.name).includes(wanted)
          ? group.items
          : group.items.filter(({ name }) => searchKey(name).includes(wanted)),
    }))
    .filter(({ items }) => items.length);

  return (
    <aside
      aria-label={t("homePages.components")}
      className="flex w-72 shrink-0 flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 className="font-semibold">{t("homePages.components")}</h2>
      <select
        aria-label={t("homePages.components")}
        className="h-9 rounded-md border border-border bg-surface px-2 text-md"
        value={tab}
        onChange={(event) => {
          setTab(event.target.value as PaletteTab);
          setSearch("");
        }}
      >
        {TABS.map((id) => (
          <option key={id} value={id}>
            {t(`homePages.tabs.${id}`)}
          </option>
        ))}
      </select>
      <input
        type="search"
        aria-label={t("homePages.search")}
        placeholder={t("homePages.search")}
        className="h-9 rounded-md border border-border bg-surface px-2 text-md"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="max-h-[70vh] min-h-0 space-y-3 overflow-auto">
        {!data ? (
          isError ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>{t("homePages.choicesFailed")}</p>
              <Button variant="secondary" size="sm" onPress={() => void refetch()}>
                {t("homePages.retry")}
              </Button>
            </div>
          ) : (
            <p role="status" className="text-sm text-text-muted">
              {t("homePages.loadingChoices")}
            </p>
          )
        ) : groups.length ? (
          groups.map((group) => (
            <section key={group.id}>
              {group.name && (
                <h3 className="pb-1 text-sm font-semibold text-text-muted">{group.name}</h3>
              )}
              <ul>
                {group.items.map(({ name, component }) => {
                  const key = JSON.stringify(component);
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-label={t("homePages.add", { name })}
                        disabled={isFull}
                        draggable={!isFull}
                        onDragStart={(event) => {
                          event.dataTransfer.setData(HOME_DRAG_TYPE, key);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => onAdd(component)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-md hover:bg-surface-hover disabled:opacity-50"
                      >
                        <span className="min-w-0 break-words">{name}</span>
                        <Icons.plus className="size-3.5 shrink-0" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : (
          <p className="text-sm text-text-muted">
            {tab === "advanced" || (all.length && search)
              ? t("homePages.noMatch")
              : t(`homePages.empty.${tab}`)}
          </p>
        )}
      </div>
    </aside>
  );
}
