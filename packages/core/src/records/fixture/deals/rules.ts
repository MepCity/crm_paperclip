import { errorText, ValidationError } from "../../../errors";
import type { FieldValue, RecordData, RecordInput } from "../../contract";
import { roundMoneyTwoDecimals } from "../../rounding";
import type { FixtureHookContext, ReadSettings } from "../hooks";
import { calendarDays } from "./history";
import { dealsPicklists } from "./picklists";

function probabilityProvided(input: RecordInput): boolean {
  return Object.hasOwn(input, "Probability") && input.Probability !== null;
}

export function expectedRevenue(
  amount: FieldValue | undefined,
  probability: FieldValue | undefined,
): number | null {
  return typeof amount === "number" && typeof probability === "number"
    ? roundMoneyTwoDecimals((amount * probability) / 100)
    : null;
}

export function applyDealRules(
  fields: Record<string, FieldValue>,
  input: RecordInput,
  previous?: Readonly<Record<string, FieldValue>>,
  ctx?: Pick<FixtureHookContext, "fieldOptions">,
): void {
  const stages = ctx?.fieldOptions?.("Deals", "Stage") ?? dealsPicklists.Stage;
  const stage = stages?.find((option) => option.storedValue === fields.Stage);
  if (!probabilityProvided(input) && (!previous || previous.Stage !== fields.Stage))
    fields.Probability = stage?.stage?.probability ?? 0;
  if (!probabilityProvided(input) && previous && previous.Stage === fields.Stage)
    fields.Probability = previous.Probability ?? stage?.stage?.probability ?? 0;
  if (
    probabilityProvided(input) &&
    (typeof input.Probability !== "number" ||
      !Number.isInteger(input.Probability) ||
      input.Probability < 0 ||
      input.Probability > 100)
  )
    throw new ValidationError({
      Probability: [errorText("probabilityRange", "Choose an integer between 0 and 100.")],
    });
  if (stage?.stage?.category !== "Closed Lost") {
    const lossReason = input.Reason_For_Loss__s;
    if (Object.hasOwn(input, "Reason_For_Loss__s") && lossReason !== null && lossReason !== "")
      throw new ValidationError({
        Reason_For_Loss__s: [errorText("chooseLostStage", "Choose a closed lost stage first.")],
      });
    fields.Reason_For_Loss__s = null;
  }
  fields.Expected_Revenue = expectedRevenue(fields.Amount, fields.Probability);
  if (!previous || previous.Stage !== fields.Stage)
    fields.Stage_Modified_Time = fields.Modified_Time ?? null;
}

/**
 * Day counts of the sales summary, derived on every read so existing deals carry them too:
 * Sales Cycle Duration runs from the deal's creation to its closing date, Overall Sales Duration
 * adds the time the lead took to convert (none for a deal not created from a lead).
 */
export function withSalesDurations(
  record: RecordData,
  _now?: Date,
  settings?: Pick<ReadSettings, "orgTimeZone">,
): RecordData {
  const { Created_Time: created, Closing_Date: closing } = record.fields;
  if (typeof created !== "string" || typeof closing !== "string") return record;
  const cycle = Math.max(0, calendarDays(created, closing, settings?.orgTimeZone));
  if (!Number.isFinite(cycle)) return record;
  const lead = record.fields.Lead_Conversion_Time;
  return {
    ...record,
    fields: {
      ...record.fields,
      Sales_Cycle_Duration: cycle,
      Overall_Sales_Duration: cycle + (typeof lead === "number" ? lead : 0),
    },
  };
}
