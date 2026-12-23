"use client";

import {
  type CircuitDefinition,
  type CircuitLine,
  type CircuitState,
  linesOf,
  type StateKind,
  type StepStatus,
} from "@crm/core/circuits/model";
import {
  Boxes,
  Building2,
  CircleCheck,
  CircleX,
  Clock,
  Code,
  FileText,
  GitBranch,
  ListChecks,
  MoveRight,
  Split,
  User,
} from "lucide-react";
import type { ComponentProps } from "react";
import { FlowCanvas } from "@/components/flow/flow-canvas";
import { useUiTranslations } from "@/i18n/client-provider";

const LOOK = {
  function: [Code, "border-t-sky-500"],
  circuit: [Boxes, "border-t-sky-500"],
  record: [FileText, "border-t-sky-500"],
  user: [User, "border-t-sky-500"],
  organization: [Building2, "border-t-sky-500"],
  pass: [MoveRight, "border-t-slate-400"],
  branch: [GitBranch, "border-t-amber-500"],
  parallel: [Split, "border-t-violet-500"],
  batch: [ListChecks, "border-t-violet-500"],
  wait: [Clock, "border-t-amber-500"],
  success: [CircleCheck, "border-t-emerald-600"],
  failure: [CircleX, "border-t-red-600"],
} as const satisfies Record<StateKind, unknown>;
const RUN_STRIPE: Record<StepStatus, string> = {
  done: "border-t-emerald-600",
  failed: "border-t-red-600",
  stopped: "border-t-slate-400",
  ready: "border-t-amber-500",
  waiting: "border-t-amber-500",
};

/** What a line that leaves a state is called. */
export function useLineName() {
  const t = useUiTranslations();
  return (state: CircuitState, line: CircuitLine): string => {
    if (line.kind === "case" && state.kind === "branch")
      return t("circuits.line.case", {
        count: state.cases.findIndex(({ id }) => id === line.id) + 1,
      });
    if (line.kind === "path" && state.kind === "parallel")
      return t("circuits.line.path", {
        count: state.paths.findIndex(({ id }) => id === line.id) + 1,
      });
    return line.kind === "case" || line.kind === "path" ? line.id : t(`circuits.line.${line.kind}`);
  };
}

/** A circuit as a drawing; `progress` colours the states a run has been through. */
export function CircuitDrawing({
  definition: { start, states },
  progress,
  ...rest
}: {
  definition: CircuitDefinition;
  progress?: ReadonlyMap<string, StepStatus>;
} & Pick<
  ComponentProps<typeof FlowCanvas>,
  "selected" | "onSelect" | "onMove" | "onConnect" | "onRemove"
>) {
  const t = useUiTranslations();
  const lineName = useLineName();
  return (
    <FlowCanvas
      nodes={states.map((state) => {
        const status = progress?.get(state.id);
        const [icon, stripe] = LOOK[state.kind];
        const label = t("circuits.box", {
          kind: t(`circuits.kind.${state.kind}`),
          name: state.name,
        });
        return {
          id: state.id,
          x: state.x,
          y: state.y,
          name: state.name,
          label: status ? `${label}, ${t(`circuits.step.${status}`)}` : label,
          icon,
          stripe: progress ? (status ? RUN_STRIPE[status] : "border-t-border") : stripe,
          outlets: linesOf(state).map((line) => ({
            id: line.id,
            label: lineName(state, line),
            to: line.to ? [line.to] : [],
            dashed: line.kind === "failure",
          })),
        };
      })}
      start={start}
      texts={{
        canvas: t("circuits.canvas"),
        hint: t(progress ? "circuits.graphHint" : "circuits.canvasHint"),
        empty: t("circuits.canvasEmpty"),
        start: t("circuits.start"),
        ends: t("circuits.ends"),
        connect: t("circuits.connectHint"),
      }}
      {...rest}
    />
  );
}
