"use client";

import type { DashboardInput, DashboardPeriod } from "@crm/core/dashboards/types";
import type { DefinitionResult } from "@crm/core/definitions";
import type { Criteria } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FULL_SCREEN_CLASS, useFullScreen } from "@/lib/use-full-screen";
import { download, type ExportFormat, exportFile } from "@/modules/reports/present";
import { relativeUpdate } from "@/modules/reports/updated";
import { ComponentGrid } from "./component-grid";
import { DashboardEditor, type EditorContext, errorKey, toInput } from "./dashboard-editor";
import { dashboardRows } from "./export";
import { componentTitle, dashboardTitle } from "./labels";
import { dashboardPath, recordsPath } from "./paths";
import { PeriodSelect } from "./period-select";
import type {
  ComponentFilters,
  ComponentFilterValue,
  ComponentResult,
  DashboardActions,
  DashboardListItem,
  DashboardView,
} from "./port";
import { ORG_OVERVIEW_ID } from "./ready-made";
import { ReorderDialog } from "./reorder-dialog";
import { SettingsDialog } from "./settings-dialog";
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
  const [period, setPeriod] = useState<DashboardPeriod | null>(initialView.period);
  const [results, setResults] = useState<Record<string, ComponentResult>>({});
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [category, setCategory] = useState<Category>("all");
  const [mode, setMode] = useState<"view" | "create" | "edit">("view");
  const [dialog, setDialog] = useState<
    "settings" | "delete" | "reorder" | "filter" | "deleteFilter" | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const stored = items.find((row) => row.id === view.id);
  const [favorite, setFavorite] = useState(stored?.favorite ?? false);
  const [isDefault, setIsDefault] = useState(stored?.isDefault ?? false);
  const readyMade = view.id === ORG_OVERVIEW_ID;
  const name = dashboardTitle(view, t);
  const canEdit = editor !== null && (stored?.canEdit ?? false);
  const screen = useFullScreen();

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
    async (
      ids: readonly string[],
      chosen: DashboardPeriod | null,
      only: string | undefined,
      narrowed: ComponentFilters,
    ) => {
      const tickets = new Map(
        ids.map((id) => {
          const next = (requests.current.get(id) ?? 0) + 1;
          requests.current.set(id, next);
          return [id, next];
        }),
      );
      const answer = await actions
        .run(initialView.id, chosen, only, narrowed, askedWide.current)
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
        setUpdatedAt(answer.value.updatedAt);
        setNow(Date.now());
      }
    },
    [actions, initialView.id],
  );
  const loadAll = (chosen = period) =>
    load(
      view.components.map(({ id }) => id),
      chosen,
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
    void load([id], period, id, next);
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
      if (reload.length)
        await load(reload, period, reload.length === 1 ? reload[0] : undefined, narrowed);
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

  const save = (fileFormat: ExportFormat) =>
    perform(
      () => actions.export(view.id, period, filters, wide),
      (run) =>
        download(
          exportFile(
            name,
            fileFormat,
            dashboardRows(view.components, run.results, readyMade, t, display, format),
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
          setPeriod(dashboard.period);
          setResults({});
          setFilters({});
          setFilterOpen(false);
          askedWide.current = null;
          setWide(null);
          setMode("view");
          void load(
            dashboard.components.map(({ id }) => id),
            dashboard.period,
            undefined,
            {},
          );
          router.refresh();
        }}
      />
    );

  const listed = items.filter((item) => inCategory(item, category, userId));
  const folders = [...new Set(listed.map((item) => item.folder))].sort(compareText);
  const samePeriod = JSON.stringify(period) === JSON.stringify(view.period);
  return (
    <section
      aria-label={t("modules.analytics.analytics")}
      className={`min-h-full bg-bg p-4 text-md text-text ${screen.on ? FULL_SCREEN_CLASS : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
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
          {isDefault && (
            <span className="text-xs text-text-muted">{t("dashboards.isDefault")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodSelect
            key={JSON.stringify(view.period)}
            label={t("dashboards.period")}
            emptyLabel={t("dashboards.ownPeriods")}
            value={period}
            onChange={(next) => {
              setPeriod(next);
              if (view.components.length) void loadAll(next);
            }}
          />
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
          {canEdit && !samePeriod && (
            <Button variant="secondary" size="compact" onPress={() => change({ period })}>
              {t("dashboards.savePeriod")}
            </Button>
          )}
          {updatedAt && (
            <span className="text-xs text-text-muted">{relativeUpdate(updatedAt, now, t)}</span>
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
              {!screen.on && (
                <MenuItem onAction={screen.enter}>{t("dashboards.fullScreen")}</MenuItem>
              )}
              {canEdit && view.components.length > 1 && (
                <MenuItem onAction={() => setDialog("reorder")}>
                  {t("dashboards.reorder.open")}
                </MenuItem>
              )}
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
              {canEdit && (
                <MenuItem
                  onAction={() => {
                    // Pending changes first: the editor starts from what is stored.
                    void queue.current.then(() => {
                      setView(saved.current);
                      setMode("edit");
                    });
                  }}
                >
                  {t("dashboards.edit")}
                </MenuItem>
              )}
              {canEdit && (
                <MenuItem onAction={() => setDialog("settings")}>
                  {t("dashboards.settings")}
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
              {canExport && (
                <MenuItem onAction={() => void save("xlsx")}>{t("dashboards.exportXlsx")}</MenuItem>
              )}
              {canExport && (
                <MenuItem onAction={() => void save("csv")}>{t("dashboards.exportCsv")}</MenuItem>
              )}
              {canExport && (
                <MenuItem onAction={() => window.print()}>{t("dashboards.print")}</MenuItem>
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
      {view.description && <p className="pb-3 text-text-muted">{view.description}</p>}
      {view.components.length ? (
        <>
          <ComponentGrid
            components={view.components}
            results={results}
            period={period}
            readyMade={readyMade}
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
            onRefresh={(id) => void load([id], period, id, filters)}
            editing={
              canEdit
                ? {
                    onChange: (components) => change({ components }),
                    onEdit: forms.onEdit,
                    onClone: forms.onClone,
                  }
                : null
            }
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
      {dialog === "settings" && (
        <SettingsDialog
          initial={view}
          folders={editor?.folders ?? []}
          subjects={editor?.subjects ?? NO_EDITOR.subjects}
          onCancel={() => setDialog(null)}
          onApply={({ name: title, description, folder, access, sharedUsers, sharedRoles }) => {
            setDialog(null);
            change({ name: title, description, folder, access, sharedUsers, sharedRoles });
          }}
        />
      )}
      {dialog === "reorder" && (
        <ReorderDialog
          items={view.components}
          titleOf={({ title }) => componentTitle(title, readyMade, t)}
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
