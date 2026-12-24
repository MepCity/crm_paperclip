"use client";

import type { DashboardComponent, DashboardInput } from "@crm/core/dashboards/types";
import type { DefinitionResult } from "@crm/core/definitions";
import type { Criteria } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger, SubmenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FULL_SCREEN_CLASS, useFullScreen } from "@/lib/use-full-screen";
import { download, type ExportFormat, exportFile } from "@/modules/reports/present";
import { ComponentGrid } from "./component-grid";
import { DashboardEditor, type EditorContext, errorKey } from "./dashboard-editor";
import { dashboardRows } from "./export";
import { OFFERS_DEFAULT_DASHBOARD } from "./extras";
import { componentTitle, dashboardTitle } from "./labels";
import { MoveDialog } from "./move-dialog";
import { dashboardPath, recordsPath } from "./paths";
import type {
  ComponentFilters,
  ComponentFilterValue,
  ComponentResult,
  DashboardActions,
  DashboardListItem,
  DashboardView,
} from "./port";
import { ReorderDialog } from "./reorder-dialog";
import { toInput } from "./stored";
import { useComponentForms } from "./use-component-forms";
import { WideFilterBar, WideFilterDialog } from "./wide-filter";

const CATEGORIES = ["all", "favorites", "mine", "shared", "public", "others"] as const;
type Category = (typeof CATEGORIES)[number];

export function inCategory(item: DashboardListItem, category: Category, userId: string): boolean {
  const mine = item.createdBy?.id === userId;
  if (category === "favorites") return item.favorite;
  if (category === "mine") return mine;
  if (category === "public") return item.access === "everyone";
  if (category === "shared") return !mine && item.access === "selected";
  if (category === "others") return !mine && item.createdBy !== null && item.access === "private";
  return true;
}

const NO_EDITOR: EditorContext = {
  people: [],
  folders: [],
  subjects: { users: [], roles: [] },
  reports: [],
  modules: [],
};

export function AnalyticsScreen({
  orgSlug,
  userId,
  items,
  view: initialView,
  savedFilter = null,
  editor,
  canExport,
  actions,
}: {
  orgSlug: string;
  userId: string;
  items: readonly DashboardListItem[];
  view: DashboardView;
  /** What this person keeps the dashboard narrowed by. */
  savedFilter?: Criteria | null;
  /** Null: this person may only look at dashboards. */
  editor: EditorContext | null;
  canExport: boolean;
  actions: DashboardActions;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const [results, setResults] = useState<Record<string, ComponentResult>>({});
  const [category, setCategory] = useState<Category>("all");
  const [mode, setMode] = useState<"view" | "create" | "edit">("view");
  const [dialog, setDialog] = useState<"delete" | "reorder" | "filter" | "deleteFilter" | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const stored = items.find((row) => row.id === view.id);
  const [favorite, setFavorite] = useState(stored?.favorite ?? false);
  const [isDefault, setIsDefault] = useState(stored?.isDefault ?? false);
  const name = dashboardTitle(view, t);
  const canEdit = editor !== null && (stored?.canEdit ?? false);
  const screen = useFullScreen();
  /** The component that goes to paper alone, and the one that goes to another dashboard. */
  const [printing, setPrinting] = useState<string | null>(null);
  const [moving, setMoving] = useState<DashboardComponent | null>(null);
  const [atHome, setAtHome] = useState<string | null>(null);
  useEffect(() => {
    if (printing === null) return;
    // The menu has to be gone first.
    const timer = setTimeout(() => {
      window.print();
      setPrinting(null);
    }, 100);
    return () => clearTimeout(timer);
  }, [printing]);

  /** Newest request per component; an older answer never replaces a newer one. */
  const requests = useRef(new Map<string, number>());
  /** What this person narrowed components by; nobody else sees it. */
  const [filters, setFilters] = useState<ComponentFilters>({});
  /** The same for the dashboard as a whole; the reference is what the next load asks. */
  const [wide, setWide] = useState(savedFilter);
  const askedWide = useRef(savedFilter);
  const [unfiltered, setUnfiltered] = useState<readonly string[]>([]);
  const [filterOpen, setFilterOpen] = useState(savedFilter !== null);
  const [kept, setKept] = useState(false);
  const load = useCallback(
    async (ids: readonly string[], only: string | undefined, narrowed: ComponentFilters) => {
      const tickets = new Map(
        ids.map((id) => {
          const next = (requests.current.get(id) ?? 0) + 1;
          requests.current.set(id, next);
          return [id, next];
        }),
      );
      const answer = await actions
        .run(initialView.id, undefined, only, narrowed, askedWide.current)
        .catch(() => null);
      const found = new Map(
        answer?.ok ? answer.value.results.map((result) => [result.id, result]) : [],
      );
      const current = ids.filter((id) => requests.current.get(id) === tickets.get(id));
      setResults((shown) => ({
        ...shown,
        ...Object.fromEntries(
          current.map((id): [string, ComponentResult] => [
            id,
            found.get(id) ?? { id, state: "unavailable", reason: "failed" },
          ]),
        ),
      }));
      if (answer?.ok) {
        const missed = answer.value.unfiltered ?? [];
        setUnfiltered((before) => [
          ...before.filter((id) => !current.includes(id)),
          ...missed.filter((id) => current.includes(id)),
        ]);
      }
    },
    [actions, initialView.id],
  );
  const loadAll = () =>
    load(
      view.components.map(({ id }) => id),
      undefined,
      filters,
    );
  const narrow = (criteria: Criteria | null) => {
    setKept(false);
    askedWide.current = criteria;
    setWide(criteria);
    if (view.components.length) void loadAll();
  };
  const filter = (id: string, value: ComponentFilterValue | null) => {
    const { [id]: _, ...others } = filters;
    const next = value ? { ...others, [id]: value } : others;
    setFilters(next);
    void load([id], id, next);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: later loads follow an action.
  useEffect(() => {
    if (view.components.length) void loadAll();
  }, []);

  async function perform<T>(work: () => Promise<DefinitionResult<T>>, done: (value: T) => void) {
    if (busy) return;
    setBusy(true);
    setErrorCode(null);
    try {
      const outcome = await work();
      if (outcome.ok) done(outcome.value);
      else setErrorCode(outcome.error.code);
    } catch {
      setErrorCode("unavailable");
    } finally {
      setBusy(false);
    }
  }

  /** Changes on the dashboard itself are stored at once, one after the other. */
  const saved = useRef(initialView);
  const queue = useRef(Promise.resolve());
  const change = (
    patch: Partial<DashboardInput>,
    reload: readonly string[] = [],
    narrowed = filters,
  ) => {
    setView((current) => ({ ...current, ...patch }));
    setErrorCode(null);
    queue.current = queue.current.then(async () => {
      const base = saved.current;
      const outcome = await actions
        .save(
          { ...toInput(base), ...patch },
          { id: base.id, expectedRevision: base.revision as number },
        )
        .catch(() => ({ ok: false as const, error: { code: "unavailable" as const } }));
      if (!outcome.ok) {
        // Show what is really stored, not the change that failed.
        setView(base);
        setErrorCode(outcome.error.code);
        return;
      }
      saved.current = outcome.value;
      if ("filter" in patch && askedWide.current) narrow(null);
      if (reload.length) await load(reload, reload.length === 1 ? reload[0] : undefined, narrowed);
      if (patch.name !== undefined || patch.access !== undefined) router.refresh();
    });
  };
  const forms = useComponentForms({
    components: view.components,
    onChange: (components) => {
      const before = new Map(view.components.map((item) => [item.id, item]));
      const changed = components.filter((item) => before.get(item.id) !== item);
      // A filter chosen for the old definition may not fit the new one.
      const kept = Object.fromEntries(
        Object.entries(filters).filter(([id]) => !changed.some((item) => item.id === id)),
      );
      setFilters(kept);
      change(
        { components },
        changed.map(({ id }) => id),
        kept,
      );
    },
    reports: editor?.reports ?? [],
    modules: editor?.modules ?? [],
    people: editor?.people ?? [],
    roles: editor?.subjects.roles ?? [],
    actions,
  });

  const save = (component: DashboardComponent, fileFormat: ExportFormat) =>
    perform(
      () => actions.export(view.id, undefined, component.id, filters, wide),
      (run) =>
        download(
          exportFile(
            componentTitle(component.title, t),
            fileFormat,
            dashboardRows([component], run.results, t, display, format),
            format,
          ),
        ),
    );

  if (mode !== "view")
    return (
      <DashboardEditor
        {...(mode === "edit" ? { initial: view } : {})}
        context={editor ?? NO_EDITOR}
        actions={actions}
        onCancel={() => setMode("view")}
        onSaved={(dashboard) => {
          if (mode === "create") {
            router.push(dashboardPath(orgSlug, dashboard.id));
            return;
          }
          saved.current = dashboard;
          setView(dashboard);
          setResults({});
          setFilters({});
          setFilterOpen(false);
          askedWide.current = null;
          setWide(null);
          setMode("view");
          void load(
            dashboard.components.map(({ id }) => id),
            undefined,
            {},
          );
          router.refresh();
        }}
      />
    );

  const listed = items.filter((item) => inCategory(item, category, userId));
  const folders = [...new Set(listed.map((item) => item.folder))].sort(compareText);
  const others = items.filter((item) => item.canEdit && item.id !== view.id);
  return (
    <section
      aria-label={t("modules.analytics.analytics")}
      className={`min-h-full bg-bg p-4 text-md text-text ${screen.on ? FULL_SCREEN_CLASS : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 print:hidden">
        <div className="group flex flex-wrap items-center gap-3">
          <select
            className={controlClass}
            aria-label={t("dashboards.category")}
            value={category}
            onChange={(event) => setCategory(event.target.value as Category)}
          >
            {CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {t(`dashboards.categories.${value}`)}
              </option>
            ))}
          </select>
          <Button
            variant="icon"
            aria-pressed={favorite}
            aria-label={t(favorite ? "dashboards.removeFavorite" : "dashboards.addFavorite", {
              name,
            })}
            isDisabled={busy}
            onPress={() =>
              void perform(
                () => actions.favorite(view.id, !favorite),
                () => {
                  setFavorite(!favorite);
                  router.refresh();
                },
              )
            }
          >
            <span aria-hidden>{favorite ? "★" : "☆"}</span>
          </Button>
          <select
            className={`${controlClass} font-semibold`}
            aria-label={t("modules.analytics.overviewSelector")}
            value={listed.some((item) => item.id === view.id) ? view.id : ""}
            onChange={(event) => router.push(dashboardPath(orgSlug, event.target.value))}
          >
            {!listed.some((item) => item.id === view.id) && (
              <option value="" disabled>
                {listed.length ? name : t("dashboards.noMatches")}
              </option>
            )}
            {folders.map((folder) => {
              const options = listed
                .filter((item) => item.folder === folder)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.favorite ? "★ " : ""}
                    {dashboardTitle(item, t)}
                  </option>
                ));
              return folder ? (
                <optgroup key={folder} label={folder}>
                  {options}
                </optgroup>
              ) : (
                options
              );
            })}
          </select>
          <span
            role="status"
            aria-label={t("modules.analytics.scopeAllUsers", {
              scope: t(`dashboards.access.${view.access}`),
            })}
            className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-text-muted"
          >
            {t(`dashboards.access.${view.access}`)}
          </span>
          {canEdit && !screen.on && (
            <Button
              variant="icon"
              size="compact"
              className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
              aria-label={t("dashboards.edit")}
              onPress={() => {
                // Pending changes first: the editor starts from what is stored.
                void queue.current.then(() => {
                  setView(saved.current);
                  setMode("edit");
                });
              }}
            >
              <Icons.fieldEdit className="size-3.5" aria-hidden />
            </Button>
          )}
          {OFFERS_DEFAULT_DASHBOARD && isDefault && (
            <span className="text-xs text-text-muted">{t("dashboards.isDefault")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view.filter && (
            <Button
              variant="icon"
              aria-expanded={filterOpen}
              aria-label={t(wide ? "dashboards.wide.active" : "dashboards.wide.open")}
              onPress={() => setFilterOpen(!filterOpen)}
            >
              <Icons.filter className={`size-4 ${wide ? "text-primary" : ""}`} aria-hidden />
            </Button>
          )}
          <Button
            variant="icon"
            aria-label={t("modules.analytics.refreshAll")}
            onPress={() => void loadAll()}
          >
            <Icons.refresh className="size-4" aria-hidden />
          </Button>
          {screen.on && (
            <Button variant="secondary" size="toolbar" onPress={screen.leave}>
              {t("dashboards.leaveFullScreen")}
            </Button>
          )}
          {canEdit && !screen.on && (
            <Button
              variant="recordSecondary"
              size="toolbar"
              isDisabled={forms.full}
              onPress={forms.openPalette}
            >
              {t("modules.analytics.addComponent")}
            </Button>
          )}
          {editor && !screen.on && (
            <Button variant="recordPrimary" size="toolbar" onPress={() => setMode("create")}>
              {t("modules.analytics.createDashboard")}
            </Button>
          )}
          <MenuTrigger>
            <Button
              variant="icon"
              aria-label={t("modules.analytics.moreActions")}
              isDisabled={busy}
            >
              <Icons.ellipsis className="size-4" aria-hidden />
            </Button>
            <Menu>
              {canEdit && (
                <MenuItem onAction={() => setDialog("filter")}>
                  {t(view.filter ? "dashboards.wide.edit" : "dashboards.wide.add")}
                </MenuItem>
              )}
              {canEdit && view.filter && (
                <MenuItem onAction={() => setDialog("deleteFilter")}>
                  {t("dashboards.wide.delete")}
                </MenuItem>
              )}
              {editor && (
                <MenuItem
                  onAction={() =>
                    void perform(
                      () => actions.clone(view.id, t("dashboards.cloneName", { name })),
                      (copy) => router.push(dashboardPath(orgSlug, copy.id)),
                    )
                  }
                >
                  {t("dashboards.clone")}
                </MenuItem>
              )}
              {canEdit && view.components.length > 1 && (
                <MenuItem onAction={() => setDialog("reorder")}>
                  {t("dashboards.reorder.open")}
                </MenuItem>
              )}
              {!screen.on && (
                <MenuItem onAction={screen.enter}>{t("dashboards.fullScreen")}</MenuItem>
              )}
              {OFFERS_DEFAULT_DASHBOARD && (
                <MenuItem
                  onAction={() =>
                    void perform(
                      () => actions.setDefault(view.id, !isDefault),
                      () => setIsDefault(!isDefault),
                    )
                  }
                >
                  {t(isDefault ? "dashboards.clearDefault" : "dashboards.makeDefault")}
                </MenuItem>
              )}
              {canEdit && (
                <MenuItem onAction={() => setDialog("delete")}>{t("dashboards.delete")}</MenuItem>
              )}
            </Menu>
          </MenuTrigger>
        </div>
      </div>
      {errorCode && (
        <p role="alert" className="pb-3 text-danger">
          {t(errorKey(errorCode))}
        </p>
      )}
      {view.filter && filterOpen && (
        <WideFilterBar
          // Conditions on fields the filter no longer offers must not stay in the form.
          key={JSON.stringify(view.filter)}
          value={wide}
          // A filter just made is offered once it is stored.
          offerOf={() => queue.current.then(() => actions.wideFilterFields(view.id))}
          onApply={(criteria) => {
            narrow(criteria);
            if (!criteria)
              void perform(
                () => actions.saveWideFilter(view.id, null),
                () => {},
              );
          }}
          onKeep={(criteria) => {
            narrow(criteria);
            void perform(
              () => actions.saveWideFilter(view.id, criteria),
              () => setKept(true),
            );
          }}
        />
      )}
      {kept && (
        <p role="status" className="pb-3 text-text-muted print:hidden">
          {t("dashboards.wide.kept")}
        </p>
      )}
      {atHome && (
        <p role="status" className="pb-3 text-text-muted print:hidden">
          {t("dashboards.addedToHome", { name: atHome })}
        </p>
      )}
      {view.description && <p className="pb-3 text-text-muted">{view.description}</p>}
      {view.components.length ? (
        <>
          <ComponentGrid
            components={view.components}
            results={results}
            filtering={{
              values: filters,
              fields: (id) => actions.filterFields(view.id, id),
              onApply: filter,
              ...(canEdit
                ? {
                    onSave: (id: string, value: ComponentFilterValue) => {
                      const { [id]: _, ...others } = filters;
                      setFilters(others);
                      change(
                        {
                          components: view.components.map((item) =>
                            item.id === id && item.filter
                              ? {
                                  ...item,
                                  filter: { ...item.filter, criteria: value.criteria },
                                  ...(value.period ? { period: value.period } : {}),
                                }
                              : item,
                          ),
                        },
                        [id],
                        others,
                      );
                    },
                  }
                : {}),
            }}
            wide={wide ? { criteria: wide, unfiltered } : undefined}
            recordsHref={(request) => recordsPath(orgSlug, view.id, request)}
            onRefresh={(id) => void load([id], id, filters)}
            editing={
              canEdit
                ? {
                    onChange: (components) => change({ components }),
                    onEdit: forms.onEdit,
                    onClone: forms.onClone,
                  }
                : null
            }
            alone={printing}
            entries={(component) => (
              <>
                {canExport && (
                  <MenuItem onAction={() => setPrinting(component.id)}>
                    {t("dashboards.card.print")}
                  </MenuItem>
                )}
                <MenuItem
                  onAction={() =>
                    void queue.current.then(() =>
                      perform(
                        () => actions.addToHome(view.id, component.id),
                        () => setAtHome(componentTitle(component.title, t)),
                      ),
                    )
                  }
                >
                  {t("dashboards.card.addToHome")}
                </MenuItem>
                {canEdit && others.length > 0 && (
                  <MenuItem onAction={() => setMoving(component)}>
                    {t("dashboards.card.move")}
                  </MenuItem>
                )}
                {canExport && (
                  <SubmenuTrigger>
                    <MenuItem>{t("dashboards.card.download")}</MenuItem>
                    <Menu>
                      <MenuItem onAction={() => void save(component, "xlsx")}>
                        {t("dashboards.card.xlsx")}
                      </MenuItem>
                      <MenuItem onAction={() => void save(component, "csv")}>
                        {t("dashboards.card.csv")}
                      </MenuItem>
                    </Menu>
                  </SubmenuTrigger>
                )}
              </>
            )}
          />
          <p className="pt-3 text-xs text-text-muted print:hidden">{t("dashboards.help")}</p>
        </>
      ) : (
        <div className="flex min-h-[60vh] flex-col items-center justify-center text-center text-text-muted">
          <Icons.barChart className="mx-auto mb-5 size-16" aria-hidden />
          <h2>{t("modules.observedFlows.noComponentsFound")}</h2>
          {canEdit && (
            <Button className="mt-5" onPress={forms.openPalette}>
              {t("modules.observedFlows.addComponent")}
            </Button>
          )}
        </div>
      )}
      {forms.dialogs}
      {moving && (
        <MoveDialog
          name={componentTitle(moving.title, t)}
          dashboards={others}
          onCancel={() => setMoving(null)}
          onMove={(to) => {
            setMoving(null);
            void queue.current.then(() =>
              perform(
                () => actions.moveComponent(view.id, moving.id, to),
                (left) => {
                  saved.current = left;
                  setView(left);
                },
              ),
            );
          }}
        />
      )}
      {dialog === "reorder" && (
        <ReorderDialog
          items={view.components}
          titleOf={({ title }) => componentTitle(title, t)}
          onCancel={() => setDialog(null)}
          onSave={(components) => {
            setDialog(null);
            change({ components });
          }}
        />
      )}
      {dialog === "filter" && (
        <WideFilterDialog
          initial={view.filter}
          modules={editor?.modules ?? []}
          fieldsOf={actions.fields}
          onCancel={() => setDialog(null)}
          onSave={(definition) => {
            setDialog(null);
            setFilterOpen(true);
            change({ filter: definition });
          }}
        />
      )}
      <ConfirmDialog
        isOpen={dialog === "deleteFilter"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("dashboards.wide.deleteTitle")}
        message={t("dashboards.wide.deleteText")}
        confirmLabel={t("dashboards.card.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          setDialog(null);
          change({ filter: undefined });
        }}
      />
      <ConfirmDialog
        isOpen={dialog === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("dashboards.deleteTitle")}
        message={t("dashboards.deleteText", { name })}
        confirmLabel={t("dashboards.card.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          setDialog(null);
          void perform(
            () => actions.remove(view.id),
            () => router.push(dashboardPath(orgSlug)),
          );
        }}
      />
    </section>
  );
}
