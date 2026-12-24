"use client";

import {
  type DashboardComponent,
  type DashboardComponentType,
  MAX_DASHBOARD_COMPONENTS,
  stylesOf,
} from "@crm/core/dashboards/types";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentDialog, copyComponent, newComponent, SourceDialog } from "./component-dialog";
import { componentTitle, styleLabel, type Translate } from "./labels";
import type { DashboardActions, ReportSourceOption, ShareSubjects } from "./port";
import { GALLERY, ORG_OVERVIEW_ID, type ReadyDashboardId } from "./ready-made";

/** Kinds of components on offer. */
export function ComponentPalette({
  onChoose,
  onGallery,
}: {
  onChoose(type: DashboardComponentType): void;
  onGallery(): void;
}) {
  const t = useUiTranslations();
  const kinds = [
    { label: t("modules.observedFlows.chart"), icon: Icons.barChart, type: "column" },
    { label: t("modules.observedFlows.kpi"), icon: Icons.activity, type: "kpi" },
    { label: t("modules.observedFlows.comparator"), icon: Icons.users, type: "comparator" },
    { label: t("modules.observedFlows.anomalyDetector"), icon: Icons.sparkles, type: "anomaly" },
    { label: t("modules.observedFlows.targetMeter"), icon: Icons.target, type: "target" },
    { label: t("modules.observedFlows.funnel"), icon: Icons.filter, type: "funnel" },
    { label: t("modules.observedFlows.cohort"), icon: Icons.calendar, type: "cohort" },
    { label: t("modules.observedFlows.quadrant"), icon: Icons.columns, type: "quadrant" },
    { label: t("modules.observedFlows.zone"), icon: Icons.target, type: "zone" },
    { label: t("modules.observedFlows.stage"), icon: Icons.columns, type: "stage" },
    { label: t("modules.observedFlows.waterfall"), icon: Icons.barChart, type: "waterfall" },
  ] as const;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2">
      {kinds.map((kind) => (
        <Button
          key={kind.label}
          variant="secondary"
          className="w-full justify-start gap-3 py-2"
          onPress={() => onChoose(kind.type)}
        >
          <kind.icon className="size-5 shrink-0 text-text-muted" aria-hidden />
          {kind.label}
        </Button>
      ))}
      <Button
        variant="secondary"
        className="col-span-full w-full justify-start gap-3 py-2"
        onPress={onGallery}
      >
        <Icons.plus className="size-5 text-text-muted" aria-hidden />
        {t("dashboards.gallery.open")}
      </Button>
    </div>
  );
}

/** A ready title nobody rewrote keeps speaking the language of whoever looks. */
const keepingTitle = (
  changed: DashboardComponent,
  before: DashboardComponent,
  t: Translate,
): DashboardComponent =>
  changed.title === componentTitle(before.title, t) ? { ...changed, title: before.title } : changed;

type Step =
  | { step: "palette" }
  | { step: "source" }
  | { step: "gallery"; section: ReadyDashboardId }
  | { step: "style"; type: DashboardComponentType }
  | { step: "form"; component: DashboardComponent; isNew: boolean; fromReport?: boolean };

/** The dialogs that add, change and copy components, for the dashboard and for its editor. */
export function useComponentForms({
  components,
  onChange,
  reports,
  modules,
  people,
  roles,
  actions,
}: {
  components: readonly DashboardComponent[];
  onChange(components: DashboardComponent[]): void;
  reports: readonly ReportSourceOption[];
  modules: readonly string[];
  people: ShareSubjects["users"];
  roles: ShareSubjects["roles"];
  actions: DashboardActions;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [state, setState] = useState<Step | null>(null);
  const close = () => setState(null);
  const choose = (type: DashboardComponentType) =>
    setState(
      type === "column"
        ? { step: "source" }
        : stylesOf(type).length
          ? { step: "style", type }
          : { step: "form", component: newComponent(type), isNew: true },
    );
  const chart = (fromReport: boolean) =>
    setState({ step: "form", component: newComponent("column"), isNew: true, fromReport });
  const openGallery = () => setState({ step: "gallery", section: ORG_OVERVIEW_ID });
  const offered = (section: ReadyDashboardId) =>
    (GALLERY.find(({ id }) => id === section)?.components ?? []).filter(({ module, rows }) =>
      [module, ...rows.map((row) => row.module)].every((name) => modules.includes(name)),
    );
  const full = components.length >= MAX_DASHBOARD_COMPONENTS;
  return {
    full,
    choose,
    openGallery,
    openPalette: () => setState({ step: "palette" }),
    onEdit: (component: DashboardComponent) =>
      setState({
        step: "form",
        component: { ...component, title: componentTitle(component.title, t) },
        isNew: false,
      }),
    onClone: (component: DashboardComponent) => {
      if (full) return;
      const copy = copyComponent(
        component,
        t("dashboards.cloneName", { name: componentTitle(component.title, t) }),
      );
      const at = components.findIndex(({ id }) => id === component.id) + 1;
      onChange([...components.slice(0, at), copy, ...components.slice(at)]);
    },
    dialogs: (
      <>
        {state?.step === "palette" && (
          <TopAlignedModal
            isOpen
            aria-labelledby={titleId}
            onOpenChange={(open) => !open && close()}
            panelStyle={{ width: "min(480px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
          >
            <div className="space-y-5 p-8">
              <header className="flex items-center justify-between">
                <h2 id={titleId} className="text-xl font-semibold">
                  {t("modules.analytics.addComponent")}
                </h2>
                <Button variant="icon" aria-label={t("common.actions.close")} onPress={close}>
                  <Icons.close className="size-5" aria-hidden />
                </Button>
              </header>
              <ComponentPalette onChoose={choose} onGallery={openGallery} />
            </div>
          </TopAlignedModal>
        )}
        {state?.step === "style" && (
          <TopAlignedModal
            isOpen
            aria-labelledby={titleId}
            onOpenChange={(open) => !open && close()}
            panelStyle={{ width: "min(420px, 95vw)" }}
          >
            <div className="space-y-5 p-8">
              <header className="flex items-center justify-between">
                <h2 id={titleId} className="text-xl font-semibold">
                  {t("dashboards.styles.title", { type: t(`dashboards.types.${state.type}`) })}
                </h2>
                <Button variant="icon" aria-label={t("common.actions.close")} onPress={close}>
                  <Icons.close className="size-5" aria-hidden />
                </Button>
              </header>
              <div className="space-y-2">
                {stylesOf(state.type).map((style) => (
                  <Button
                    key={style}
                    variant="secondary"
                    className="w-full justify-start py-2"
                    onPress={() =>
                      setState({
                        step: "form",
                        component: newComponent(state.type, style),
                        isNew: true,
                      })
                    }
                  >
                    {styleLabel(state.type, style, t)}
                  </Button>
                ))}
              </div>
            </div>
          </TopAlignedModal>
        )}
        {state?.step === "gallery" && (
          <TopAlignedModal
            isOpen
            aria-labelledby={titleId}
            onOpenChange={(open) => !open && close()}
            panelStyle={{ width: "min(960px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
          >
            <div className="space-y-5 p-8">
              <header className="flex items-center justify-between">
                <h2 id={titleId} className="text-xl font-semibold">
                  {t("dashboards.gallery.title")}
                </h2>
                <Button variant="icon" aria-label={t("common.actions.close")} onPress={close}>
                  <Icons.close className="size-5" aria-hidden />
                </Button>
              </header>
              <div className="grid gap-5 sm:grid-cols-[13rem_1fr]">
                <nav aria-label={t("dashboards.gallery.kinds")} className="flex flex-col gap-1">
                  {GALLERY.map(({ id }) => (
                    <Button
                      key={id}
                      variant={id === state.section ? "primary" : "ghost"}
                      className="w-full justify-start"
                      aria-pressed={id === state.section}
                      onPress={() => setState({ step: "gallery", section: id })}
                    >
                      {t(`dashboards.readyNames.${id}` as MessageKey)}
                    </Button>
                  ))}
                </nav>
                <div className="grid grid-cols-1 content-start gap-2 md:grid-cols-2">
                  {offered(state.section).map((component) => (
                    <Button
                      key={component.id}
                      variant="secondary"
                      className="w-full justify-start py-2 text-left"
                      onPress={() => {
                        close();
                        onChange([...components, copyComponent(component, component.title)]);
                      }}
                    >
                      <span className="flex min-w-0 flex-col whitespace-normal">
                        {componentTitle(component.title, t)}
                        <span className="text-xs font-normal text-text-muted">
                          {t(`dashboards.types.${component.type}`)}
                        </span>
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </TopAlignedModal>
        )}
        {state?.step === "source" && (
          <SourceDialog
            onQuick={() => chart(false)}
            onReport={() => chart(true)}
            onCancel={close}
          />
        )}
        {state?.step === "form" && (
          <ComponentDialog
            initial={state.component}
            isNew={state.isNew}
            fromReport={state.fromReport ?? false}
            reports={reports}
            modules={modules}
            people={people}
            roles={roles}
            actions={actions}
            onCancel={close}
            onDone={(component) => {
              close();
              onChange(
                state.isNew
                  ? [...components, component]
                  : components.map((item) =>
                      item.id === component.id ? keepingTitle(component, item, t) : item,
                    ),
              );
            }}
          />
        )}
      </>
    ),
  };
}
