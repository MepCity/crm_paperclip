import { type AdsSummary, aggregateAdsSummary } from "@crm/core/ads";
import { ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDayRange } from "@crm/core/format";
import { homeAmount, type OrgContext } from "@crm/core/records";
import { getAds, getAttribution } from "./ads";
import { getRecordService } from "./records";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `from`/`to` are inclusive calendar days (`YYYY-MM-DD`) of `timeZone`; either may be empty. */
export function summaryRange(
  from: string | null | undefined,
  to: string | null | undefined,
  timeZone: string,
) {
  const day = (value: string | null | undefined, field: string) => {
    if (value && !(DAY.test(value) && Number.isFinite(Date.parse(value))))
      throw new ValidationError({ [field]: ["Use YYYY-MM-DD."] });
    return value || undefined;
  };
  const range = zonedDayRange(day(from, "from"), day(to, "to"), timeZone);
  if (range.from && range.before && range.from >= range.before)
    throw new ValidationError({ to: ["The end date must not be before the start date."] });
  return { from: range.from, to: range.before };
}

function amountOf(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return 0;
}

/**
 * Ads summary: current attribution of every Lead/Contact/Deal the user can read,
 * per campaign → ad group → keyword, with the summed deal Amount.
 */
export async function loadAdsSummary(
  ctx: OrgContext,
  range: { from?: string | null; to?: string | null } = {},
): Promise<AdsSummary> {
  const window = summaryRange(range.from, range.to, ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  const [rows, tree] = await Promise.all([
    getAttribution().listCurrent(ctx, window),
    getAds().getTree(ctx),
  ]);
  const records = getRecordService(ctx);
  const visible: typeof rows = [];
  const dealAmounts = new Map<string, number>();
  for (const row of rows) {
    try {
      // Record-level access: records the user cannot read (or deleted ones) are not counted.
      const record = await records.get(row.recordModule, row.recordId);
      if (row.recordModule === "Deals")
        dealAmounts.set(row.recordId, homeAmount(record.fields, amountOf(record.fields.Amount)));
      visible.push(row);
    } catch (error) {
      if (!(error instanceof NotFoundError || error instanceof ForbiddenError)) throw error;
    }
  }
  return aggregateAdsSummary(
    visible,
    {
      campaigns: new Map(tree.campaigns.map((c) => [c.id, c.name])),
      groups: new Map(tree.groups.map((g) => [g.id, g.name])),
      keywords: new Map(tree.keywords.map((k) => [k.id, k.name])),
    },
    dealAmounts,
  );
}
