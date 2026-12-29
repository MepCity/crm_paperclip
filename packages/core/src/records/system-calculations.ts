import type { FieldValue } from "./contract";
import { percentOf } from "./decimal";

/** How the application works out a field that no organization has defined. */
export interface SystemCalculation {
  /** The fields of the record that it reads: whoever sees the result learns something of them. */
  uses: readonly string[];
}

/** The amount of a deal that its probability lets expect. */
export function expectedRevenue(
  amount: FieldValue | undefined,
  probability: FieldValue | undefined,
): number | null {
  return typeof amount === "number" && typeof probability === "number"
    ? percentOf(amount, probability, 2)
    : null;
}

const CALCULATIONS: Readonly<Record<string, Readonly<Record<string, SystemCalculation>>>> = {
  Deals: {
    Expected_Revenue: { uses: ["Amount", "Probability"] },
    Sales_Cycle_Duration: { uses: ["Created_Time", "Closing_Date"] },
    Overall_Sales_Duration: { uses: ["Created_Time", "Closing_Date", "Lead_Conversion_Time"] },
  },
  Calls: { Call_Duration_in_seconds: { uses: ["Call_Duration"] } },
};
const NONE: Readonly<Record<string, SystemCalculation>> = {};
/** The fields of a module that the application works out from others of the same record. */
export const systemCalculations = (module: string): Readonly<Record<string, SystemCalculation>> =>
  Object.hasOwn(CALCULATIONS, module) ? (CALCULATIONS[module] ?? NONE) : NONE;
