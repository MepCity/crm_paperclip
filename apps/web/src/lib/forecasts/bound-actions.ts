import type { ForecastActions } from "@/modules/forecasts/port";
import {
  createForecast,
  decideForecastTarget,
  deleteForecast,
  lockForecastTargets,
  previewForecastSettings,
  proposeForecastTarget,
  saveForecastSettings,
  saveForecastTargets,
  updateForecast,
} from "./actions";

/** Server actions bound to one organization, ready to hand to a client screen. */
export const forecastActions = (orgSlug: string): ForecastActions => ({
  previewSettings: previewForecastSettings.bind(null, orgSlug),
  saveSettings: saveForecastSettings.bind(null, orgSlug),
  create: createForecast.bind(null, orgSlug),
  update: updateForecast.bind(null, orgSlug),
  remove: deleteForecast.bind(null, orgSlug),
  setTargets: saveForecastTargets.bind(null, orgSlug),
  lock: lockForecastTargets.bind(null, orgSlug),
  propose: proposeForecastTarget.bind(null, orgSlug),
  decide: decideForecastTarget.bind(null, orgSlug),
});
