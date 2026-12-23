"use client";

import {
  type DashboardComponent,
  type DashboardComponentType,
  MAX_DASHBOARD_COMPONENTS,
} from "@crm/core/dashboards/types";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentDialog, copyComponent, newComponent, SourceDialog } from "./component-dialog";
import type { DashboardActions, ReportSourceOption } from "./port";

/** Kinds of components on offer. Those without a type are not built in this application yet. */
export function ComponentPalette({ onChoose }: { onChoose(type: DashboardComponentType): void }) {
  const t = useUiTranslations();
  const kinds = [
    { label: t("modules.observedFlows.chart"), icon: Icons.barChart, type: "column" },
    { label: t("modules.observedFlows.kpi"), icon: Icons.activity, type: "kpi" },
    { label: t("modules.observedFlows.comparator"), icon: Icons.users },
    { label: t("modules.observedFlows.anomalyDetector"), icon: Icons.sparkles, type: "anomaly" },
    { label: t("modules.observedFlows.targetMeter"), icon: Icons.target, type: "target" },
    { label: t("modules.observedFlows.funnel"), icon: Icons.filter, type: "funnel" },
    { label: t("modules.observedFlows.cohort"), icon: Icons.calendar, type: "cohort" },
    { label: t("modules.observedFlows.quadrant"), icon: Icons.columns, type: "quadrant" },
    { label: t("modules.observedFlows.zone"), icon: Icons.target },
    { label: t("modules.observedFlows.stage"), icon: Icons.columns },
    { label: t("modules.observedFlows.waterfall"), icon: Icons.barChart, type: "waterfall" },
  ] as const;
  return (
    <div className="space-y-2">
      {kinds.map((kind) => (
        <Button
          key={kind.label}
          variant="secondary"
          className="w-full justify-start gap-3 py-2"
          {...("type" in kind
            ? { onPress: () => onChoose(kind.type) }
            : { laterModule: "M13" as const })}
        >
          <kind.icon className="size-5 text-text-muted" aria-hidden />
          {kind.label}
        </Button>
      ))}
    </div>
  );
}

type Step =
  | { step: "palette" }
  | { step: "source" }
  | { step: "form"; component: DashboardComponent; isNew: boolean; fromReport?: boolean };

/** The dialogs that add, change and copy components, for the dashboard and for its editor. */
export function useComponentForms({
  components,
  onChange,
  reports,
  modules,
  actions,
}: {
  components: readonly DashboardComponent[];
  onChange(components: DashboardComponent[]): void;
  reports: readonly ReportSourceOption[];
  modules: readonly string[];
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
        : { step: "form", component: newComponent(type), isNew: true },
    );
  const chart = (fromReport: boolean) =>
    setState({ step: "form", component: newComponent("column"), isNew: true, fromReport });
  const full = components.length >= MAX_DASHBOARD_COMPONENTS;
  return {
    full,
    choose,
    openPalette: () => setState({ step: "palette" }),
    onEdit: (component: DashboardComponent) => setState({ step: "form", component, isNew: false }),
    onClone: (component: DashboardComponent) => {
      if (full) return;
      const copy = copyComponent(component, t("dashboards.cloneName", { name: component.title }));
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
            panelStyle={{ width: "min(420px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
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
              <ComponentPalette onChoose={choose} />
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
            actions={actions}
            onCancel={close}
            onDone={(component) => {
              close();
              onChange(
                state.isNew
                  ? [...components, component]
                  : components.map((item) => (item.id === component.id ? component : item)),
              );
            }}
          />
        )}
      </>
    ),
  };
}
