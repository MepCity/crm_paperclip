import { listMemberIds, type OrgContext } from "@crm/core";
import { isAppError } from "@crm/core/errors";
import {
  createForecastService,
  type ForecastService,
  type ForecastSource,
} from "@crm/core/forecasts";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { saveForecastCategories } from "@crm/core/records/pipeline-service";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getRecordService } from "@/lib/records";

/**
 * Every deal of the organization: a forecast adds up what a person may not open record by record,
 * and the service itself decides who sees which part.
 */
const allRecords = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    system: true,
    schema: getCustomizationCoordinator(),
    listMemberIds: () => listMemberIds(ctx.orgId),
  });

export const forecastSource: ForecastSource = {
  fields: async (ctx) => (await allRecords(ctx).getModule("Deals")).fields,
  deals: (ctx, { from, to, fields }) =>
    allRecords(ctx).readAll("Deals", {
      filters: { field: "Closing_Date", comparator: "between", value: [from, to] },
      fields,
    }),
  readable: async (ctx, ids) => {
    const records = getRecordService(ctx);
    const found = await Promise.all(
      ids.map((id) =>
        records.get("Deals", id).then(
          () => [id],
          (error: unknown) => {
            if (isAppError(error)) return [];
            throw error;
          },
        ),
      ),
    );
    return new Set(found.flat());
  },
  setStageCategories: saveForecastCategories,
  currency: async (ctx) => (await allRecords(ctx).getHomeCurrency()).isoCode,
};

let shared: ForecastService | undefined;
export const forecasts = (): ForecastService =>
  (shared ??= createForecastService({ source: forecastSource }));
