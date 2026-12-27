"use client";

import {
  CLASSIC_TASK_LIST,
  HOME_ACTIVITIES,
  HOME_TASK_VIEWS,
  type HomeActivities,
  type HomeComponent,
  type HomeList,
  type HomeLists,
} from "@crm/core/home-pages/model";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { CARD_HOVER_CONTROL, type GridEditing, GridFrame } from "@/modules/analytics/grid-frame";
import { ReorderDialog } from "@/modules/analytics/reorder-dialog";
import { rememberHomeActivities, rememberHomeList } from "./actions";
import { HomeComponentBody } from "./home-component";
import { homeComponentTitle } from "./home-text";
import type { HomeResults } from "./port";

/** What decides the content; moving, resizing and renaming do not. */
const contentOf = ({ title: _t, width: _w, height: _h, ...content }: HomeComponent) =>
  JSON.stringify(content);

/** The components of a page in a short list, by the names their cards have. */
export function HomeReorder({
  orgSlug,
  components,
  ...dialog
}: {
  orgSlug: string;
  components: readonly HomeComponent[];
  busy: boolean;
  onSave(components: HomeComponent[]): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { data } = useHomeResults(orgSlug, components, HOME_ACTIVITIES);
  return (
    <ReorderDialog
      {...dialog}
      items={components}
      titleOf={(component) => homeComponentTitle(component, data?.[component.id], t, display)}
    />
  );
}

function useHomeResults(
  orgSlug: string,
  components: readonly HomeComponent[],
  { period, columns }: Pick<HomeActivities, "period" | "columns">,
  setups: HomeLists = {},
  designId?: string,
) {
  // What only changes how a list looks needs no new records.
  const lists = Object.fromEntries(
    Object.entries(setups).flatMap(([id, { columns: names, perPage }]) =>
      names || perPage ? [[id, { columns: names, perPage }]] : [],
    ),
  );
  const read = components.filter(({ kind }) => kind !== "text" && kind !== "links");
  const key = ["home", orgSlug, period, columns, lists, read.map(contentOf).sort(), designId];
  const { data, isError } = useQuery({
    queryKey: key,
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, "/crm/v2.2/home_components", {
          method: "POST",
          read: true,
          body: { components: read, period, columns, lists, ...(designId ? { designId } : {}) },
        })) as { results: HomeResults }
      ).results,
    enabled: read.length > 0,
    placeholderData: keepPreviousData,
  });
  return { data, isError };
}

/** The components of a home page with what they show to this person. */
export function HomeCanvas({
  orgSlug,
  components,
  activities: remembered = HOME_ACTIVITIES,
  page = null,
  editing = null,
  layout,
}: {
  orgSlug: string;
  components: readonly HomeComponent[];
  /** How the person left the list of their open activities. */
  activities?: HomeActivities;
  /** The page of the person and how they set up its lists; null while it is being built. */
  page?: { id: string; lists: HomeLists } | null;
  editing?: GridEditing<HomeComponent> | null;
  layout?: (
    items: readonly HomeComponent[],
    card: (component: HomeComponent) => ReactNode,
  ) => ReactNode;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const client = useQueryClient();
  const [activities, setActivities] = useState(remembered);
  const [lists, setLists] = useState<HomeLists>(page?.lists ?? {});
  const [problem, setProblem] = useState<string | null>(null);
  const classic = page?.id === "classic";
  const isTasks = ({ id }: HomeComponent) => classic && id === CLASSIC_TASK_LIST;
  /** The task list of the classic page shows the view chosen in its heading. */
  const shown = components.map((component) =>
    component.kind === "view" && isTasks(component)
      ? { ...component, viewId: lists[component.id]?.view ?? component.viewId }
      : component,
  );
  const { data, isError } = useHomeResults(
    orgSlug,
    shown,
    activities,
    lists,
    layout ? page?.id : undefined,
  );
  function setUp(component: HomeComponent, next: HomeList) {
    if (!page) return;
    setLists((all) => ({ ...all, [component.id]: next }));
    setProblem(null);
    void rememberHomeList(orgSlug, page.id, component.id, next)
      .then((state) => state.status === "error" && setProblem(state.message))
      .catch(() => setProblem(t("homePages.listNotKept")));
  }
  const titleOf = (component: HomeComponent) => {
    const view = isTasks(component) ? lists[component.id]?.view : undefined;
    return view
      ? t(`homePages.taskViews.${view}`)
      : homeComponentTitle(component, data?.[component.id], t, display);
  };
  const refresh = () => void client.invalidateQueries({ queryKey: ["home", orgSlug] });
  function choose(next: HomeActivities) {
    setActivities(next);
    // The list already shows the choice; that it is not remembered is no reason to interrupt.
    void rememberHomeActivities(orgSlug, next).catch(() => undefined);
  }
  const body = (component: HomeComponent) => {
    const result = data?.[component.id];
    return (
      <HomeComponentBody
        orgSlug={orgSlug}
        component={component}
        result={
          layout && result?.state === "unavailable" && result.reason === "missing"
            ? { state: "unavailable", reason: "forbidden" }
            : result
        }
        failed={isError}
        title={titleOf(component)}
        list={
          page && component.kind === "view"
            ? {
                value: lists[component.id] ?? {},
                onChange: (next) => setUp(component, next),
                badges: classic && component.module === "Tasks",
              }
            : null
        }
        activities={activities}
        onActivities={choose}
        onRefresh={refresh}
        editing={editing !== null}
      />
    );
  };
  return (
    <>
      {problem && (
        <p role="alert" className="pb-3 text-sm text-danger">
          {problem}
        </p>
      )}
      {layout ? (
        layout(shown, (component) => (
          <article className="flex min-w-0 flex-col gap-2 rounded-md bg-surface p-3 shadow-xs">
            <h2 className="text-[length:var(--size-card-title-font)] font-semibold text-text-strong">
              {titleOf(component)}
            </h2>
            {body(component)}
          </article>
        ))
      ) : (
        <GridFrame
          items={shown}
          titleOf={titleOf}
          heading={(component, title) =>
            isTasks(component) ? (
              <MenuTrigger>
                <Button
                  variant="ghost"
                  size="compact"
                  className="gap-1 px-1"
                  aria-label={t("homePages.chooseView", { name: title })}
                >
                  <span className="text-[length:var(--size-card-title-font)] font-semibold text-text">
                    {title}
                  </span>
                  <Icons.chevronDown aria-hidden className="size-3" />
                </Button>
                <Menu
                  selectionMode="single"
                  selectedKeys={[lists[component.id]?.view ?? HOME_TASK_VIEWS[0]]}
                  onAction={(key) => {
                    const view = HOME_TASK_VIEWS.find((id) => id === key);
                    // Columns belong to the view they were chosen for.
                    const { columns: _, ...kept } = lists[component.id] ?? {};
                    if (view) setUp(component, { ...kept, view });
                  }}
                >
                  {HOME_TASK_VIEWS.map((id) => (
                    <MenuItem key={id} id={id}>
                      {t(`homePages.taskViews.${id}`)}
                    </MenuItem>
                  ))}
                </Menu>
              </MenuTrigger>
            ) : null
          }
          deleteMessage={(name) => t("homePages.deleteComponentText", { name })}
          editing={editing && { ...editing, arrange: true }}
          tools={(component, title) =>
            ["text", "links", "activities"].includes(component.kind) ? null : (
              <Button
                variant="icon"
                size="compact"
                aria-label={t("homePages.refresh", { name: title })}
                className={CARD_HOVER_CONTROL}
                onPress={refresh}
              >
                <Icons.refresh className="size-3.5" aria-hidden />
              </Button>
            )
          }
        >
          {body}
        </GridFrame>
      )}
    </>
  );
}
