import type { Criteria, PicklistOption } from "../records/contract";
import type { SplitKind } from "../records/deal-team";

/** Top-down splits the company's target; bottom-up adds up what people propose. */
export type ForecastModel = "top_down" | "bottom_up";
/** What the rows are: roles with their people, or territories with theirs. */
export type ForecastHierarchy = "roles" | "territories";
/** Whose a deal is: its owner's, or everybody's who has a share in the split. */
export type ForecastSplit = "none" | SplitKind;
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
  /** Roles when absent, and always while territory management is off. */
  hierarchy?: ForecastHierarchy;
  /** What the revenue of a person is made of; the owner alone when absent. */
  split?: ForecastSplit;
  /** The field that deal revenue is read from; null while revenue is not forecast. */
  revenueField: RevenueField | null;
  /** Whether the number of deals is forecast. */
  quantity: boolean;
  /** Names of the custom categories, and new names of the built-in ones. */
  categories: Partial<Record<OpenCategory, string>>;
  /** Open category per stored stage value; kept at the stage itself, not in these settings. */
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

/** What a stage stores for each category; the settings of pipelines write the same names. */
export const STAGE_FORECAST: Readonly<Record<OpenCategory, string>> = {
  pipeline: "Pipeline",
  best_case: "Best Case",
  committed: "Committed",
  custom_1: "Custom 1",
  custom_2: "Custom 2",
};
const OWN_CATEGORY: Readonly<Record<string, OpenCategory>> = {
  ...Object.fromEntries(
    OPEN_CATEGORIES.map((id) => [STAGE_FORECAST[id].toLowerCase(), id] as const),
  ),
  commit: "committed",
};
/** The category of a deal stage. Won and lost stages always have the same one. */
export function stageCategory(
  settings: Pick<ForecastSettingsInput, "categories">,
  option: PicklistOption | undefined,
): ForecastCategory {
  const stage = option?.stage;
  if (stage?.category === "Closed Won") return "closed";
  if (stage?.category === "Closed Lost") return "omitted";
  const own = OWN_CATEGORY[stage?.forecastCategory.toLowerCase() ?? ""];
  // A custom category without a name is switched off.
  return own && openCategories(settings.categories).includes(own) ? own : "pipeline";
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
  /** In a forecast by split: `owner` has a share in this deal, and this is whose it is. */
  dealOwner?: string;
  /** The territory it is in; absent in forecasts by role. */
  territory?: string | null;
  /** Name of the stage; `stageValue` is what the deal stores. */
  stage: string;
  stageValue: string;
  closingDate: string;
  category: ForecastCategory;
  /** In the home currency; null when the deal has no amount. One per deal for quantities. */
  value: number | null;
}
export interface Figure {
  count: number;
  value: number;
  /** The deals of a forecast by split: somebody else can have a share in the same one. */
  ids?: readonly string[];
}
export type CategoryFigures = Partial<Record<ForecastCategory, Figure>>;

/** Adds decimals without the noise of binary fractions. */
export const addUp = (values: readonly number[]): number =>
  Number(values.reduce((sum, value) => sum + value, 0).toFixed(6));

/** Adds figures up; a deal that several people share counts once. */
function added(figures: readonly Figure[]): Figure {
  const value = addUp(figures.map((figure) => figure.value));
  if (!figures.some(({ ids }) => ids))
    return { count: addUp(figures.map((figure) => figure.count)), value };
  const ids = [...new Set(figures.flatMap((figure) => figure.ids ?? []))];
  return { count: ids.length, value, ids };
}
/** Figures as they are shown, without the deals behind them. */
export const shownFigures = (figures: CategoryFigures): CategoryFigures =>
  Object.fromEntries(
    Object.entries(figures).map(([category, { count, value }]) => [category, { count, value }]),
  );

export function mergeFigures(parts: readonly CategoryFigures[]): CategoryFigures {
  const merged: CategoryFigures = {};
  for (const category of [...OPEN_CATEGORIES, "closed", "omitted"] as const) {
    const figures = parts.flatMap((part) => part[category] ?? []);
    if (figures.length) merged[category] = added(figures);
  }
  return merged;
}

/** The figures of every owner. */
export function ownerFigures(
  deals: readonly ForecastDeal[],
  /** The row a deal counts in, when that is not its owner's. */
  rowOf: (deal: ForecastDeal) => string = (deal) => deal.owner,
): Record<string, CategoryFigures> {
  const byOwner = new Map<string, Map<ForecastCategory, ForecastDeal[]>>();
  for (const deal of deals) {
    const row = rowOf(deal);
    const own = byOwner.get(row) ?? new Map<ForecastCategory, ForecastDeal[]>();
    byOwner.set(row, own);
    const counted = own.get(deal.category) ?? [];
    own.set(deal.category, counted);
    counted.push(deal);
  }
  return Object.fromEntries(
    [...byOwner].map(([owner, categories]) => [
      owner,
      Object.fromEntries(
        [...categories].map(([category, counted]) => {
          const value = addUp(counted.map((deal) => deal.value ?? 0));
          // Two people of a split can be in one row, such as that of former members.
          const ids = counted.some(({ dealOwner }) => dealOwner !== undefined)
            ? [...new Set(counted.map(({ id }) => id))]
            : undefined;
          return [
            category,
            ids ? { count: ids.length, value, ids } : { count: counted.length, value },
          ];
        }),
      ),
    ]),
  );
}
