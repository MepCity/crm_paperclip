import type { Criteria, PicklistOption } from "../records/contract";

/** Top-down splits the company's target; bottom-up adds up what people propose. */
export type ForecastModel = "top_down" | "bottom_up";
export type ForecastMeasure = "revenue" | "quantity";
export const REVENUE_FIELDS = ["Amount", "Expected_Revenue"] as const;
export type RevenueField = (typeof REVENUE_FIELDS)[number];

/** Categories of open deals; the last two exist once an administrator has named them. */
export const OPEN_CATEGORIES = [
  "pipeline",
  "best_case",
  "committed",
  "custom_1",
  "custom_2",
] as const;
export type OpenCategory = (typeof OPEN_CATEGORIES)[number];
export type ForecastCategory = OpenCategory | "closed" | "omitted";
export const isCustomCategory = (id: OpenCategory) => id === "custom_1" || id === "custom_2";

export interface ForecastSettingsInput {
  model: ForecastModel;
  /** The field that deal revenue is read from; null while revenue is not forecast. */
  revenueField: RevenueField | null;
  /** Whether the number of deals is forecast. */
  quantity: boolean;
  /** Names of the custom categories, and new names of the built-in ones. */
  categories: Partial<Record<OpenCategory, string>>;
  /** Open category per stored stage value; a stage without one keeps its own category. */
  stages: Record<string, OpenCategory>;
}
export interface ForecastSettings extends ForecastSettingsInput {
  updatedBy: string;
  updatedAt: string;
}

/** What a changed configuration or fiscal year does to the forecasts there are. */
export interface ForecastEffect {
  deleted: number;
  archived: number;
}
export const NO_EFFECT: ForecastEffect = { deleted: 0, archived: 0 };

export const openCategories = (names: ForecastSettingsInput["categories"]): OpenCategory[] =>
  OPEN_CATEGORIES.filter((id) => !isCustomCategory(id) || names[id]);

const OWN_CATEGORY: Readonly<Record<string, OpenCategory>> = {
  "best case": "best_case",
  committed: "committed",
  commit: "committed",
};
/** The category of a deal stage. Won and lost stages always have the same one. */
export function stageCategory(
  settings: Pick<ForecastSettingsInput, "categories" | "stages">,
  option: PicklistOption | undefined,
): ForecastCategory {
  const stage = option?.stage;
  if (stage?.category === "Closed Won") return "closed";
  if (stage?.category === "Closed Lost") return "omitted";
  const chosen = option && settings.stages[option.storedValue];
  if (chosen && openCategories(settings.categories).includes(chosen)) return chosen;
  return OWN_CATEGORY[stage?.forecastCategory.toLowerCase() ?? ""] ?? "pipeline";
}

export type ForecastUnit = "period" | "quarter";
export interface ForecastInput {
  name: string;
  measure: ForecastMeasure;
  unit: ForecastUnit;
  /** Fiscal year and the number of the period or quarter in it. */
  year: number;
  number: number;
  /** Null counts every deal. */
  criteria: Criteria | null;
  targets: Record<string, number | null>;
}
/** Forecasts can be made for this many fiscal years back and ahead. */
export const YEARS_BACK = 2;
export const YEARS_AHEAD = 1;
/** Forecasts whose period has not ended. */
export const MAX_ACTIVE_FORECASTS = 20;
export const MAX_TARGET = 1e15;

export type ForecastState = "upcoming" | "active" | "completed" | "archived";
export type TargetStatus = "submitted" | "approved" | "rejected";
export interface ForecastTarget {
  amount: number | null;
  proposed: number | null;
  status: TargetStatus | null;
}

/** A deal of a forecast, as counted. */
export interface ForecastDeal {
  id: string;
  name: string;
  owner: string;
  stage: string;
  closingDate: string;
  category: ForecastCategory;
  /** In the home currency; null when the deal has no amount. One per deal for quantities. */
  value: number | null;
}
export interface Figure {
  count: number;
  value: number;
}
export type CategoryFigures = Partial<Record<ForecastCategory, Figure>>;

/** Adds decimals without the noise of binary fractions. */
export const addUp = (values: readonly number[]): number =>
  Number(values.reduce((sum, value) => sum + value, 0).toFixed(6));

export function mergeFigures(parts: readonly CategoryFigures[]): CategoryFigures {
  const merged: CategoryFigures = {};
  for (const category of [...OPEN_CATEGORIES, "closed", "omitted"] as const) {
    const figures = parts.flatMap((part) => part[category] ?? []);
    if (figures.length)
      merged[category] = {
        count: addUp(figures.map((figure) => figure.count)),
        value: addUp(figures.map((figure) => figure.value)),
      };
  }
  return merged;
}

/** The figures of every owner. */
export function ownerFigures(deals: readonly ForecastDeal[]): Record<string, CategoryFigures> {
  const byOwner = new Map<string, Map<ForecastCategory, number[]>>();
  for (const deal of deals) {
    const own = byOwner.get(deal.owner) ?? new Map<ForecastCategory, number[]>();
    byOwner.set(deal.owner, own);
    const values = own.get(deal.category) ?? [];
    own.set(deal.category, values);
    values.push(deal.value ?? 0);
  }
  return Object.fromEntries(
    [...byOwner].map(([owner, categories]) => [
      owner,
      Object.fromEntries(
        [...categories].map(([category, values]) => [
          category,
          { count: values.length, value: addUp(values) },
        ]),
      ),
    ]),
  );
}
