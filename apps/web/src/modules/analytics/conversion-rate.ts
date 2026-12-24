/** Per cent with two decimals; null when there is nothing to take a part of. */
export const conversionRate = (reached: number, of: number): number | null =>
  of > 0 ? Math.round((reached / of) * 10_000) / 100 : null;
