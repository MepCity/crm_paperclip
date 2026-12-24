"use client";

import type { Dashboard, DashboardComponent, DashboardInput } from "@crm/core/dashboards/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentGrid } from "./component-grid";
import { PeriodSelect } from "./period-select";
import type {
  ComponentResult,
  DashboardActions,
  DashboardView,
  ReportSourceOption,
  ShareSubjects,
} from "./port";
import { SettingsDialog } from "./settings-dialog";
import { ComponentPalette, useComponentForms } from "./use-component-forms";

export interface EditorContext {
  /** Everybody in the organization, for comparing people. */
  people: ShareSubjects["users"];
  folders: readonly string[];
  subjects: ShareSubjects;
  reports: readonly ReportSourceOption[];
  modules: readonly string[];
}
export const errorKey = (code: string): MessageKey =>
  ["conflict", "forbidden", "not_found", "validation"].includes(code)
    ? (`dashboards.errors.${code}` as MessageKey)
    : "dashboards.errors.unavailable";
/** The stored part of a dashboard, without its identity. */
export const toInput = (view: DashboardInput): DashboardInput => ({
  name: view.name,
  description: view.description,
  folder: view.folder,
  access: view.access,
  sharedUsers: view.sharedUsers,
  sharedRoles: view.sharedRoles,
  period: view.period,
  components: view.components,
  ...(view.filter ? { filter: view.filter } : {}),
});
/** What decides the numbers; moving, resizing and renaming do not. */
const queryOf = ({ title: _t, width: _w, height: _h, ...query }: DashboardComponent) =>
  JSON.stringify(query);

/** Builds a new dashboard or changes a stored one; nothing is stored before Save. */
export function DashboardEditor({
  initial,
  context,
  actions,
  onSaved,
  onCancel,
}: {
  /** Undefined: a new dashboard. */
  initial?: DashboardView;
  context: EditorContext;
  actions: DashboardActions;
  onSaved(dashboard: Dashboard): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<DashboardInput>(() =>
    initial
      ? toInput(initial)
      : {
          name: t("modules.analytics.untitled"),
          description: "",
          folder: "",
          access: "private",
          sharedUsers: [],
          sharedRoles: [],
          period: null,
          components: [],
        },
  );
  const [results, setResults] = useState<Record<string, ComponentResult>>({});
  const [settings, setSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /** Repeating the same save after a lost answer must not create a second dashboard. */
  const saveKey = useRef<string | null>(null);
  const requests = useRef(new Map<string, number>());
  const update = (patch: Partial<DashboardInput>) => {
    saveKey.current = null;
    setDraft((current) => ({ ...current, ...patch }));
  };

  const compute = useCallback(
    async (components: readonly DashboardComponent[], period: DashboardInput["period"]) => {
      const ticket = new Map(
        components.map(({ id }) => {
          const next = (requests.current.get(id) ?? 0) + 1;
          requests.current.set(id, next);
          return [id, next];
        }),
      );
      const answer = await actions.preview(components, period).catch(() => null);
      const failed = (id: string): ComponentResult => ({
        id,
        state: "unavailable",
        reason: "failed",
      });
      const list = answer?.ok
        ? answer.value.results
        : components.map((component) => failed(component.id));
      setResults((current) => ({
        ...current,
        ...Object.fromEntries(
          list
            // An older answer must not replace a newer one.
            .filter(({ id }) => requests.current.get(id) === ticket.get(id))
            .map((result) => [result.id, result]),
        ),
      }));
    },
    [actions],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the stored components are computed once.
  useEffect(() => {
    if (draft.components.length) void compute(draft.components, draft.period);
  }, []);

  const setComponents = (components: DashboardComponent[]) => {
    const known = new Map(draft.components.map((item) => [item.id, queryOf(item)]));
    const changed = components.filter((item) => known.get(item.id) !== queryOf(item));
    update({ components });
    if (changed.length) void compute(changed, draft.period);
  };
  const forms = useComponentForms({
    components: draft.components,
    onChange: setComponents,
    reports: context.reports,
    modules: context.modules,
    people: context.people,
    roles: context.subjects.roles,
    actions,
  });

  async function save() {
    if (saving) return;
    setSaving(true);
    setErrorCode(null);
    saveKey.current ??= crypto.randomUUID();
    try {
      const result = await actions.save(
        { ...draft, name: draft.name.trim() },
        initial?.revision
          ? { id: initial.id, expectedRevision: initial.revision }
          : { idempotencyKey: saveKey.current },
      );
      if (result.ok) onSaved(result.value);
      else setErrorCode(result.error.code);
    } catch {
      setErrorCode("unavailable");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-label={t(initial ? "dashboards.edit" : "modules.observedFlows.createDashboard")}
      className="flex min-h-screen bg-bg"
    >
      <aside
        aria-label={t("modules.observedFlows.components")}
        className="w-64 shrink-0 border-r border-border p-5"
      >
        <h2 className="mb-5 text-xl font-semibold">{t("modules.observedFlows.components")}</h2>
        {forms.full ? (
          <p role="status">{t("dashboards.full", { count: draft.components.length })}</p>
        ) : (
          <ComponentPalette onChoose={forms.choose} />
        )}
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-start gap-5 border-b border-border bg-surface p-5">
          <div className="w-96 space-y-3">
            <TextField
              label={t("modules.observedFlows.dashboardName")}
              hideLabel
              value={draft.name}
              maxLength={255}
              onChange={(name) => update({ name })}
              autoFocus
            />
            <TextField
              label={t("modules.observedFlows.dashboardDescription")}
              hideLabel
              placeholder={t("modules.observedFlows.enterDescription")}
              value={draft.description}
              maxLength={4000}
              onChange={(description) => update({ description })}
            />
          </div>
          <span className="inline-flex items-center gap-2 rounded border border-border px-3 py-1">
            <Icons.userRound className="size-4" aria-hidden />
            {t(`dashboards.access.${draft.access}`)}
          </span>
          <Button
            variant="icon"
            aria-label={t("modules.observedFlows.editDashboardAccess")}
            onPress={() => setSettings(true)}
          >
            <Icons.fieldEdit className="size-4" aria-hidden />
          </Button>
          <PeriodSelect
            label={t("dashboards.period")}
            emptyLabel={t("dashboards.ownPeriods")}
            value={draft.period}
            onChange={(period) => {
              update({ period });
              if (draft.components.length) void compute(draft.components, period);
            }}
          />
          <div className="ml-auto flex gap-3">
            <Button variant="secondary" onPress={onCancel} isDisabled={saving}>
              {t("modules.observedFlows.cancel")}
            </Button>
            <Button
              isDisabled={!draft.name.trim() || saving}
              isPending={saving}
              onPress={() => void save()}
            >
              {t("modules.observedFlows.save")}
            </Button>
          </div>
        </header>
        {errorCode && (
          <p role="alert" className="p-4 text-danger">
            {t("modules.observedFlows.dashboardCouldNotBeSaved")} {t(errorKey(errorCode))}
          </p>
        )}
        <div className="p-4">
          {draft.components.length ? (
            <ComponentGrid
              components={draft.components}
              results={results}
              period={draft.period}
              recordsHref={null}
              onRefresh={(id) =>
                void compute(
                  draft.components.filter((item) => item.id === id),
                  draft.period,
                )
              }
              editing={{ onChange: setComponents, onEdit: forms.onEdit, onClone: forms.onClone }}
            />
          ) : (
            <div className="mx-auto mt-16 max-w-lg rounded bg-surface p-12 text-center">
              <Icons.barChart className="mx-auto mb-5 size-16 text-text-muted" aria-hidden />
              <h2 className="text-xl">{t("modules.observedFlows.selectAComponent")}</h2>
              <p className="mt-3">
                {t("modules.observedFlows.buildYourDashboardByAddingComponents")}
              </p>
            </div>
          )}
        </div>
      </div>
      {forms.dialogs}
      {settings && (
        <SettingsDialog
          initial={draft}
          folders={context.folders}
          subjects={context.subjects}
          onCancel={() => setSettings(false)}
          onApply={({ name, description, folder, access, sharedUsers, sharedRoles }) => {
            update({ name, description, folder, access, sharedUsers, sharedRoles });
            setSettings(false);
          }}
        />
      )}
    </section>
  );
}
