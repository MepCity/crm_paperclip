import type { Forecast } from "@crm/core/forecasts";
import type {
  Figure,
  ForecastEffect,
  ForecastInput,
  ForecastSettingsInput,
} from "@crm/core/forecasts/model";
import type { ActionState } from "@/lib/action";

export type ForecastResult<T = void> =
  | { status: "success"; value: T }
  | Extract<ActionState, { status: "error" }>;

export interface ForecastActions {
  previewSettings(input: ForecastSettingsInput): Promise<ForecastResult<ForecastEffect>>;
  saveSettings(input: ForecastSettingsInput, agreed: ForecastEffect): Promise<ForecastResult>;
  create(input: ForecastInput): Promise<ForecastResult<string>>;
  update(id: string, input: Pick<ForecastInput, "name" | "criteria">): Promise<ForecastResult>;
  remove(id: string): Promise<ForecastResult>;
  setTargets(id: string, targets: Record<string, number | null>): Promise<ForecastResult>;
  lock(id: string, locked: boolean): Promise<ForecastResult>;
  propose(id: string, value: number, node: string): Promise<ForecastResult>;
  decide(
    id: string,
    input: { node: string; approve: boolean; proposed: number },
  ): Promise<ForecastResult>;
}

/** One line of the list: a forecast as it stands for the chosen role or user. */
export interface ForecastLine
  extends Pick<
    Forecast,
    "id" | "name" | "measure" | "unit" | "year" | "number" | "from" | "to" | "state" | "locked"
  > {
  currency: string;
  target: number | null;
  /** Sum of the targets below when it differs from the target. */
  mismatch: number | null;
  achieved: Figure;
  open: Figure;
}
