import { roundAmount } from "./decimal";

export function roundMoneyTwoDecimals(value: number): number {
  return roundAmount(value, 2);
}
