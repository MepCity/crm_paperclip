"use client";

import {
  type KioskDefinition,
  type KioskElement,
  type Outlet,
  outletsOf,
} from "@crm/core/kiosks/model";
import { GitBranch, Monitor, Repeat, Zap } from "lucide-react";
import { FlowCanvas } from "@/components/flow/flow-canvas";
import { useUiTranslations } from "@/i18n/client-provider";
import { replaceElement } from "./draft";

const ICONS = { screen: Monitor, decision: GitBranch, action: Zap, loop: Repeat } as const;
const STRIPES = {
  screen: "border-t-sky-500",
  decision: "border-t-amber-500",
  action: "border-t-emerald-600",
  loop: "border-t-violet-500",
} as const;

/** What a line is called: a button, a branch, or the kind of the line. */
export function useOutletLabel() {
  const t = useUiTranslations();
  return (element: KioskElement, { id }: Outlet): string => {
    if (element.kind === "screen")
      return element.buttons.find((button) => button.id === id)?.label || t("kiosks.unnamed");
    if (element.kind === "decision" && id !== "otherwise")
      return element.branches.find((branch) => branch.id === id)?.label || t("kiosks.unnamed");
    if (element.kind === "loop") return t(id === "body" ? "kiosks.line.body" : "kiosks.line.after");
    return t(
      id === "otherwise"
        ? "kiosks.line.otherwise"
        : id === "failure"
          ? "kiosks.line.failure"
          : "kiosks.line.next",
    );
  };
}

/** The kiosk as a drawing. */
export function KioskCanvas({
  definition,
  selected,
  onSelect,
  onChange,
  onConnect,
  onRemove,
}: {
  definition: KioskDefinition;
  selected: string | null;
  onSelect: (id: string) => void;
  onChange: (definition: KioskDefinition) => void;
  onConnect: (from: string, outlet: string, to: string) => void;
  onRemove: (id: string) => void;
}) {
  const t = useUiTranslations();
  const outletLabel = useOutletLabel();
  return (
    <FlowCanvas
      nodes={definition.elements.map((element) => {
        const name = element.name || t("kiosks.unnamed");
        return {
          id: element.id,
          x: element.x,
          y: element.y,
          name,
          label: t(`kiosks.named.${element.kind}`, { name }),
          icon: ICONS[element.kind],
          stripe: STRIPES[element.kind],
          outlets: outletsOf(element).map((outlet) => ({
            id: outlet.id,
            label: outletLabel(element, outlet),
            to: outlet.to ? [outlet.to] : [],
            dashed: outlet.id === "failure",
          })),
        };
      })}
      start={definition.start}
      selected={selected}
      texts={{
        canvas: t("kiosks.canvas"),
        hint: t("kiosks.canvasHint"),
        empty: t("kiosks.canvasEmpty"),
        start: t("kiosks.start"),
        ends: t("kiosks.ends"),
        connect: t("kiosks.connectHint"),
      }}
      onSelect={onSelect}
      onMove={(id, place) => {
        const element = definition.elements.find((item) => item.id === id);
        if (element) onChange(replaceElement(definition, { ...element, ...place }));
      }}
      onConnect={onConnect}
      onRemove={onRemove}
    />
  );
}
